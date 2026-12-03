import type { EdgeId, FaceId, Vec3 } from "@loadpath/contracts"
import type { Refinement, VolumeMesh } from "@loadpath/mesher-gmsh"
import type { LoadedGeometry } from "@loadpath/study"
import type { MeshPlan } from "./request.ts"
import { distanceToNodes, facesNear, nodeAt, sharedNodes } from "./regions.ts"

/*
 * Singularity detection (contract: "Results and quality"). After the main solve:
 *   1. find up to MAX_SPOTS hot spots: skin nodes in descending von Mises order down to
 *      SPOT_FLOOR × peak, at least CLUSTER_SIZES element sizes apart and at most one per sharp
 *      edge or support/load boundary;
 *   2. re-mesh with half the local element size on the smallest face each spot lies on;
 *   3. compare the peak within GROWTH_SIZES of each spot between the two meshes.
 * A spot whose peak grows more than GROWTH_LIMIT and that sits on a sharp concave edge or on the
 * boundary of a supported or loaded face is a singularity: the stress there has no finite limit,
 * so the whole feature (every node within GROWTH_SIZES of it) is excluded from the trusted peak.
 * Growth above the limit elsewhere means the mesh is not converged yet; at or below it the spot
 * is converged.
 */

const MAX_SPOTS = 3
const SPOT_FLOOR = 0.3
const CLUSTER_SIZES = 4
/** A spot within this many element sizes of a face lies on it. */
const ON_FACE_SIZES = 0.05
const GROWTH_SIZES = 1.5
/**
 * A spot within this many element sizes of a sharp edge or boundary belongs to it. Equal to
 * GROWTH_SIZES, the radius excluded around a singular feature: a spot inside that zone is the
 * feature's, never a separate hot spot.
 */
const ON_FEATURE_SIZES = GROWTH_SIZES
export const GROWTH_LIMIT = 0.1

export interface HotSpot {
  readonly at: Vec3
  readonly vonMises: number
  /** Mean element edge length around the spot in the first mesh, mm. */
  readonly localSize: number
  /** Faces re-meshed finer for the check. */
  readonly faces: readonly FaceId[]
  /** The sharp edge or support/load boundary the spot sits on, if any. */
  readonly cause: SpotCause | null
}

/** Mean corner-to-corner edge length of the elements that use `node`. */
const elementSizeAround = (mesh: VolumeMesh, node: number, fallback: number): number => {
  let total = 0
  let count = 0
  const elements = mesh.elements.length / 10
  const pairs = [
    [0, 1],
    [1, 2],
    [2, 0],
    [0, 3],
    [1, 3],
    [2, 3],
  ] as const
  for (let e = 0; e < elements; e++) {
    let uses = false
    for (let k = 0; k < 10; k++) if (mesh.elements[10 * e + k] === node) uses = true
    if (!uses) continue
    for (const [a, b] of pairs) {
      const pa = nodeAt(mesh, mesh.elements[10 * e + a] ?? 0)
      const pb = nodeAt(mesh, mesh.elements[10 * e + b] ?? 0)
      total += Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2])
      count += 1
    }
  }
  return count === 0 ? fallback : total / count
}

export type SpotCause =
  | { readonly kind: "sharpEdge"; readonly edge: EdgeId }
  | { readonly kind: "supportBoundary"; readonly face: FaceId }
  | { readonly kind: "loadBoundary"; readonly face: FaceId }

export interface BoundaryFaces {
  readonly supported: ReadonlySet<FaceId>
  readonly loaded: ReadonlySet<FaceId>
}

/** A place where stress can be unbounded, with the mesh nodes that lie on it. */
export interface FeatureAnchor {
  readonly cause: SpotCause
  readonly key: string
  readonly nodes: readonly number[]
}

const causeKey = (cause: SpotCause): string =>
  cause.kind === "sharpEdge" ? `edge:${cause.edge}` : `${cause.kind}:${cause.face}`

/** Nodes of `faces` shared with a face outside the set: where a support or load ends. */
const boundaryAnchors = (
  mesh: VolumeMesh,
  geometry: LoadedGeometry,
  faces: ReadonlySet<FaceId>,
  kind: "supportBoundary" | "loadBoundary",
): FeatureAnchor[] =>
  [...faces].flatMap((face) => {
    const neighbours = (geometry.faces.get(face)?.adjacent ?? []).filter((f) => !faces.has(f))
    const nodes = [...new Set(neighbours.flatMap((n) => sharedNodes(mesh, face, n)))]
    const cause: SpotCause = { kind, face }
    return nodes.length === 0 ? [] : [{ cause, key: causeKey(cause), nodes }]
  })

/** Sharp concave edges and support/load boundaries, located on one mesh. */
export const featureAnchors = (
  mesh: VolumeMesh,
  geometry: LoadedGeometry,
  boundary: BoundaryFaces,
): readonly FeatureAnchor[] => [
  ...geometry.index.edges.flatMap((edge) => {
    if (!edge.sharpConcave || edge.faces.length < 2) return []
    const [a, b] = edge.faces as readonly [FaceId, FaceId]
    const nodes = sharedNodes(mesh, a, b)
    const cause: SpotCause = { kind: "sharpEdge", edge: edge.id }
    return nodes.length === 0 ? [] : [{ cause, key: causeKey(cause), nodes }]
  }),
  ...boundaryAnchors(mesh, geometry, boundary.supported, "supportBoundary"),
  ...boundaryAnchors(mesh, geometry, boundary.loaded, "loadBoundary"),
]

const anchorAt = (
  mesh: VolumeMesh,
  anchors: readonly FeatureAnchor[],
  p: Vec3,
  tolerance: number,
): FeatureAnchor | null =>
  anchors.find((a) => distanceToNodes(mesh, a.nodes, p) <= tolerance) ?? null

/**
 * The smallest face the spot lies on. Refining it halves the element size at the spot (the spot
 * is on that face) without re-meshing large neighbouring faces whole.
 */
const refinementFaces = (
  mesh: VolumeMesh,
  geometry: LoadedGeometry,
  at: Vec3,
  localSize: number,
): FaceId[] => {
  const touching = facesNear(mesh, at, ON_FACE_SIZES * localSize).map((f) => f.face)
  const area = (f: FaceId) => geometry.faces.get(f)?.area ?? Infinity
  const smallest = touching.toSorted((a, b) => area(a) - area(b))[0]
  return smallest === undefined ? [] : [smallest]
}

/**
 * Hot spots in descending stress order. Spots are at least CLUSTER_SIZES element sizes apart,
 * and at most one sits on each sharp edge or boundary, so one long singular edge cannot use up
 * every slot and hide another hot spot.
 */
export const findHotSpots = (
  mesh: VolumeMesh,
  vonMises: Float64Array,
  globalSize: number,
  anchors: readonly FeatureAnchor[],
  geometry: LoadedGeometry,
): readonly HotSpot[] => {
  const skin = [...new Set(mesh.surfaceTriangles)].toSorted(
    (a, b) => (vonMises[b] ?? 0) - (vonMises[a] ?? 0),
  )
  const peak = vonMises[skin[0] ?? 0] ?? 0
  if (!(peak > 0)) return []
  const picked: { node: number; at: Vec3; anchor: FeatureAnchor | null }[] = []
  const tolerance = ON_FEATURE_SIZES * globalSize
  for (const node of skin) {
    if ((vonMises[node] ?? 0) < SPOT_FLOOR * peak || picked.length >= MAX_SPOTS) break
    const at = nodeAt(mesh, node)
    const far = picked.every(
      (p) =>
        Math.hypot(p.at[0] - at[0], p.at[1] - at[1], p.at[2] - at[2]) > CLUSTER_SIZES * globalSize,
    )
    if (!far) continue
    const anchor = anchorAt(mesh, anchors, at, tolerance)
    if (anchor !== null && picked.some((p) => p.anchor?.key === anchor.key)) continue
    picked.push({ node, at, anchor })
  }
  return picked.map(({ node, at, anchor }) => {
    const localSize = elementSizeAround(mesh, node, globalSize)
    return {
      at,
      vonMises: vonMises[node] ?? 0,
      localSize,
      faces: refinementFaces(mesh, geometry, at, localSize),
      cause: anchor?.cause ?? null,
    }
  })
}

/**
 * The check's re-solve may have at most this many times the first mesh's nodes. A direct solver's
 * time grows as about nodes^1.2–1.4, so the re-solve costs at most about 2.5× the first solve.
 */
export const RESOLVE_NODE_FACTOR = 2

/** The mesh plan for the check: the original plan plus half-size refinement around each spot. */
export const refinedPlan = (plan: MeshPlan, spots: readonly HotSpot[]): MeshPlan => ({
  globalSize: plan.globalSize,
  refinements: [
    ...plan.refinements,
    ...spots
      .filter((s) => s.faces.length > 0)
      .map((s): Refinement => ({ faces: s.faces, size: s.localSize / 2 })),
  ],
})

/**
 * Nodes added by refining a face of `area` to `size` in a mesh of global size `h` whose density
 * is `density` nodes per mm³ at unit element size (nodes ≈ density · volume / size³). Integrates
 * the excess density over the mesher's sizing field: `size` out to `size` from the face, then
 * growing linearly back to `h` at `size + 3(h − size)`, on the material side of the face.
 */
const refinementNodes = (area: number, size: number, h: number, density: number): number => {
  if (!(size < h)) return 0
  const core = size * (1 / size ** 3 - 1 / h ** 3)
  const ramp = 3 * (1 / (2 * size ** 2) - 1 / (2 * h ** 2) - (h - size) / h ** 3)
  return density * area * (core + ramp)
}

export interface CheckPlan {
  /** The mesh plan of the re-solve: the original plan refined around `checked`. */
  readonly plan: MeshPlan
  /** Spots the re-solve checks, in descending stress order. */
  readonly checked: readonly HotSpot[]
  /** Spots left out because refining them would take the re-solve past its node budget. */
  readonly unchecked: readonly HotSpot[]
}

export interface FirstMesh {
  readonly nodes: number
  /** Part volume, mm³. */
  readonly volume: number
}

/**
 * Choose the spots to check so the refined mesh stays within RESOLVE_NODE_FACTOR × the first
 * mesh's nodes: in stress order, each spot is checked if the estimated added nodes of all checked
 * refinements still fit. The estimate is coarse; `withoutWeakest` is the fallback when the real
 * mesh still comes out too large.
 */
export const planCheck = (
  plan: MeshPlan,
  spots: readonly HotSpot[],
  first: FirstMesh,
  geometry: LoadedGeometry,
): CheckPlan => {
  const h = plan.globalSize
  const density = (first.nodes * h ** 3) / first.volume
  const budget = (RESOLVE_NODE_FACTOR - 1) * first.nodes
  const finest = new Map<FaceId, number>()
  const cost = (sizes: ReadonlyMap<FaceId, number>) =>
    [...sizes].reduce(
      (sum, [face, size]) =>
        sum + refinementNodes(geometry.faces.get(face)?.area ?? 0, size, h, density),
      0,
    )
  const checked: HotSpot[] = []
  const unchecked: HotSpot[] = []
  for (const spot of spots) {
    const trial = new Map(finest)
    for (const face of spot.faces)
      trial.set(face, Math.min(trial.get(face) ?? Infinity, spot.localSize / 2))
    if (cost(trial) <= budget) {
      checked.push(spot)
      for (const [face, size] of trial) finest.set(face, size)
    } else unchecked.push(spot)
  }
  return { plan: refinedPlan(plan, checked), checked, unchecked }
}

/** The same check without its weakest checked spot, for a refined mesh that came out too big. */
export const withoutWeakest = (plan: MeshPlan, check: CheckPlan): CheckPlan => {
  const checked = check.checked.slice(0, -1)
  const dropped = check.checked.slice(-1)
  const unchecked = [...check.unchecked, ...dropped].toSorted((a, b) => b.vonMises - a.vonMises)
  return { plan: refinedPlan(plan, checked), checked, unchecked }
}

/** Largest nodal value within `radius` of `p`. */
export const peakNear = (
  mesh: VolumeMesh,
  values: Float64Array,
  p: Vec3,
  radius: number,
): { readonly value: number; readonly node: number } => {
  let value = 0
  let node = -1
  const r2 = radius * radius
  for (let i = 0; i < values.length; i++) {
    const dx = (mesh.nodes[3 * i] ?? 0) - p[0]
    const dy = (mesh.nodes[3 * i + 1] ?? 0) - p[1]
    const dz = (mesh.nodes[3 * i + 2] ?? 0) - p[2]
    if (dx * dx + dy * dy + dz * dz <= r2 && (values[i] ?? 0) > value) {
      value = values[i] ?? 0
      node = i
    }
  }
  return { value, node }
}

export type SpotKind = "singularity" | "unconverged" | "converged"

export interface SpotAssessment {
  readonly spot: HotSpot
  readonly kind: SpotKind
  readonly before: number
  readonly after: number
  /** (after / before − 1) × 100 */
  readonly growthPct: number
  /** Why the stress there can be unbounded; null when the spot is on smooth, free surface. */
  readonly cause: SpotCause | null
  /** Radius around `spot.at` excluded from the trusted peak when this is a singularity, mm. */
  readonly radius: number
}

/** Compare each spot's local peak between the first mesh and the refined one. */
export const assessSpots = (
  spots: readonly HotSpot[],
  first: { readonly mesh: VolumeMesh; readonly vonMises: Float64Array },
  refined: { readonly mesh: VolumeMesh; readonly vonMises: Float64Array },
): readonly SpotAssessment[] =>
  spots.map((spot) => {
    const radius = GROWTH_SIZES * spot.localSize
    const before = peakNear(first.mesh, first.vonMises, spot.at, radius).value
    const after = peakNear(refined.mesh, refined.vonMises, spot.at, radius).value
    const growth = before > 0 ? after / before - 1 : 0
    const cause = spot.cause
    const kind: SpotKind =
      growth <= GROWTH_LIMIT ? "converged" : cause !== null ? "singularity" : "unconverged"
    return { spot, kind, before, after, growthPct: growth * 100, cause, radius }
  })

/**
 * 1 for trusted nodes, 0 for nodes within an assessment's radius of a singular feature. The
 * whole feature is excluded (every node near that sharp edge or boundary), not only the spot:
 * a singular edge is singular along its length.
 */
export const trustedMask = (
  mesh: VolumeMesh,
  assessments: readonly SpotAssessment[],
  anchors: readonly FeatureAnchor[],
): Uint8Array => {
  const count = mesh.nodes.length / 3
  const mask = new Uint8Array(count).fill(1)
  for (const a of assessments) {
    if (a.kind !== "singularity" || a.cause === null) continue
    const key = causeKey(a.cause)
    const anchor = anchors.find((f) => f.key === key)
    const centres = anchor === undefined ? [] : anchor.nodes.map((n) => nodeAt(mesh, n))
    if (centres.length === 0) centres.push(a.spot.at)
    const r2 = a.radius * a.radius
    for (let i = 0; i < count; i++) {
      if (mask[i] === 0) continue
      const x = mesh.nodes[3 * i] ?? 0
      const y = mesh.nodes[3 * i + 1] ?? 0
      const z = mesh.nodes[3 * i + 2] ?? 0
      for (const c of centres) {
        const dx = x - c[0]
        const dy = y - c[1]
        const dz = z - c[2]
        if (dx * dx + dy * dy + dz * dz <= r2) {
          mask[i] = 0
          break
        }
      }
    }
  }
  return mask
}
