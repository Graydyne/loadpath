import {
  type EdgeId,
  type FaceId,
  type SupportKind,
  type Vec3,
  cross,
  dot,
  insidePatch,
  scale,
  sub,
} from "@loadpath/contracts"
import {
  type Refinement,
  type VolumeMesh,
  refinementCells,
  refinementEdgeCells,
} from "@loadpath/mesher-gmsh"
import type { LoadedGeometry, PlacedPatch } from "@loadpath/study"
import type { ExclusionOf } from "./exclusion.ts"
import { type Extreme, spanOver, surfaceNodes } from "./extremes.ts"
import type { MeshPlan } from "./request.ts"
import { distanceToNodes, facesNear, nodeAt, sharedNodes } from "./regions.ts"
import { type SettledField, comparePlaces, settle, strongestFirst } from "./settled.ts"

/*
 * Singularity detection (contract: "Results and quality"). After the main solve:
 *   1. find up to MAX_SPOTS hot spots: skin nodes in descending von Mises order down to
 *      SPOT_FLOOR × peak, at least CLUSTER_SIZES element sizes apart and at most one per sharp
 *      edge or support/load boundary;
 *   2. re-mesh with half the local element size on the smallest face each spot lies on;
 *   3. compare the peak within GROWTH_SIZES of each spot between the two meshes.
 * A spot sits on a feature when it is within ON_FEATURE_SIZES local element sizes of it; near is
 * not on. A spot on the edge of a fixed support is a singularity whatever it grew: a rigid hold
 * meeting a free surface has no finite stress (Williams 1952), and one refinement step can read
 * that as anything from 0 to +40%. A spot on a sharp concave edge or on the edge of another
 * support or a load is a singularity when its peak grows more than GROWTH_LIMIT. Either way the
 * whole feature (every node within its exclusion distance, exclusion.ts) is excluded from the
 * trusted peak. Growth is read at the spot only: nodes on any other feature are left out of it,
 * so a smooth spot beside a singular edge is not charged with the edge's growth.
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
 * A spot within this many global element sizes of a sharp edge or boundary, or within the
 * feature's exclusion distance if that is larger, is in the feature's zone: once one spot sits on
 * the feature, no other spot in its zone is a separate hot spot.
 */
const IN_ZONE_SIZES = GROWTH_SIZES
/**
 * A spot within this many of its local element sizes of a feature sits on it: its peak node is
 * on the feature or one element from it, so the feature sets its value. Nodes this close to a
 * feature a spot does not sit on are left out of that spot's growth.
 */
const ON_FEATURE_SIZES = 1
export const GROWTH_LIMIT = 0.1
/**
 * A hot spot stands out from the surface: its stress is more than this many times the median
 * surface stress. A bar in uniform tension has every surface node at 99.999 MPa ± 1e-9, so its
 * highest nodes are rounding, not hot spots; the same bar with its root fixed peaks 2% above the
 * median at its fixed edge on a 5 mm mesh (26% on 2.5 mm: singular), which must still be checked.
 */
const SPOT_CONTRAST = 1.01
/**
 * Two stresses within this share of each other are a tie: which reads higher is mesh noise. The
 * L-bracket's mirror-image bolt holes read 91.9 and 88.4 MPa on one mesh and 92.66 and 92.65 on
 * another build of the same mesher, and the top and underside of its base beside a hole swap
 * places. Every choice the check makes by ranking stresses (which spots, which fit the node
 * budget, where the verdict is read) takes a tie whole, so the answer never depends on which of
 * two near-equal places a mesh happens to number first.
 */
const TIE_BAND = 0.05

/** `a` and `b` (MPa, either order) are a tie. */
const ties = (a: number, b: number): boolean => Math.min(a, b) >= (1 - TIE_BAND) * Math.max(a, b)

export interface HotSpot {
  readonly at: Vec3
  readonly vonMises: number
  /** Mean element edge length around the spot in the first mesh, mm. */
  readonly localSize: number
  /** Faces re-meshed finer for the check; for a ball, the faces its centre lies on. */
  readonly faces: readonly FaceId[]
  /** Instead of faces: a ball of this radius (mm) about `at` re-meshed finer. */
  readonly ball?: number
  /** Element size the check re-meshes to, mm; half `localSize` when absent (see `checkSize`). */
  readonly size?: number
  /** The sharp edge or support/load boundary the spot sits on, if any. */
  readonly cause: SpotCause | null
}

/** The element size the check re-meshes a spot to, mm: half the first mesh's, unless set. */
const checkSize = (spot: Pick<HotSpot, "localSize" | "size">): number =>
  spot.size ?? spot.localSize / 2

/** Mean corner-to-corner edge length of the elements that use `node`. */
export const elementSizeAround = (mesh: VolumeMesh, node: number, fallback: number): number => {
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
  | { readonly kind: "supportBoundary"; readonly face: FaceId; readonly support: SupportKind }
  | { readonly kind: "loadBoundary"; readonly face: FaceId }
  /** Where a bond across a gap ends: the tie holds one side like a support (assemblies spec 03). */
  | { readonly kind: "bondBoundary"; readonly face: FaceId }
  /** The edge of a contact face: like a flat punch's edge (Johnson 1985), singular (spec 05 §7). */
  | { readonly kind: "contactBoundary"; readonly face: FaceId }
  /**
   * The edge of faces a connector's spider holds rigid (a spring's or rigid link's faces, a bolt
   * head's or nut's bearing ring; assemblies specs 07 and 08): `edge` names it in words.
   */
  | { readonly kind: "connectorBoundary"; readonly face: FaceId; readonly edge: string }

/** A fixed support holds every translation: its edge, where it meets free surface, is singular. */
export const isRigidHold = (cause: SpotCause | null): boolean =>
  (cause?.kind === "supportBoundary" && cause.support === "fixed") ||
  cause?.kind === "connectorBoundary"

export interface BoundaryFaces {
  /** Each held face and how: "fixed" wherever a fixed support holds it. */
  readonly supported: ReadonlyMap<FaceId, SupportKind>
  readonly loaded: ReadonlySet<FaceId>
  /** Faces a bond across a gap ties. */
  readonly tied: ReadonlySet<FaceId>
  /** Faces of contact pairs. */
  readonly contact: ReadonlySet<FaceId>
  /** Supports and loads on patches: their boundary is the patch's outline. */
  readonly patches: readonly (
    | { readonly kind: "support"; readonly support: SupportKind; readonly placed: PlacedPatch }
    | { readonly kind: "load"; readonly placed: PlacedPatch }
  )[]
  /** Faces connectors hold rigid: a whole face, or a bearing ring round a hole in it. */
  readonly connectors: readonly ConnectorBoundary[]
}

/** A face a connector holds rigid, and the words for its edge. */
export interface ConnectorBoundary {
  readonly face: FaceId
  /** "the edge of Bolt-1's head". */
  readonly edge: string
  /** A bolt's bearing ring on the face; null when the whole face is held. */
  readonly ring: {
    readonly centre: Vec3
    readonly normal: Vec3
    readonly inner: number
    readonly outer: number
  } | null
}

/** A place where stress can be unbounded, with the mesh nodes that lie on it. */
export interface FeatureAnchor {
  readonly cause: SpotCause
  readonly key: string
  readonly nodes: readonly number[]
}

const causeKey = (cause: SpotCause): string =>
  cause.kind === "sharpEdge" ? `edge:${cause.edge}` : `${cause.kind}:${cause.face}`

/** Nodes of each face shared with a face outside the set: where a support or load ends. */
const boundaryAnchors = (
  mesh: VolumeMesh,
  geometry: LoadedGeometry,
  causes: ReadonlyMap<FaceId, SpotCause>,
): FeatureAnchor[] =>
  [...causes].flatMap(([face, cause]) => {
    const neighbours = (geometry.faces.get(face)?.adjacent ?? []).filter((f) => !causes.has(f))
    const nodes = [...new Set(neighbours.flatMap((n) => sharedNodes(mesh, face, n)))]
    return nodes.length === 0 ? [] : [{ cause, key: causeKey(cause), nodes }]
  })

/** Nodes of a patch's face on its outline: where a support or load on the patch ends. */
const patchAnchors = (
  mesh: VolumeMesh,
  geometry: LoadedGeometry,
  patches: BoundaryFaces["patches"],
): FeatureAnchor[] =>
  patches.flatMap((patch, i) => {
    const tolerance = 1e-5 * geometry.diagonal
    const { placed } = patch
    const { center, shape, frame } = placed
    const nodes = (mesh.faceNodeSets[placed.host.id] ?? []).filter((n) => {
      const p = nodeAt(mesh, n)
      return (
        insidePatch(p, center, shape, frame, tolerance) &&
        !insidePatch(p, center, shape, frame, -tolerance)
      )
    })
    const cause: SpotCause =
      patch.kind === "support"
        ? { kind: "supportBoundary", face: placed.host.id, support: patch.support }
        : { kind: "loadBoundary", face: placed.host.id }
    return nodes.length === 0 ? [] : [{ cause, key: `${causeKey(cause)}:patch${i}`, nodes }]
  })

/** Sharp concave edges and support/load boundaries, located on one mesh. */
export const featureAnchors = (
  mesh: VolumeMesh,
  geometry: LoadedGeometry,
  boundary: BoundaryFaces,
): readonly FeatureAnchor[] => [
  ...geometry.index.edges.flatMap((edge) => {
    const [a, b] = edge.faces
    if (!edge.sharpConcave || a === undefined || b === undefined) return []
    const nodes = sharedNodes(mesh, a, b)
    const cause: SpotCause = { kind: "sharpEdge", edge: edge.id }
    return nodes.length === 0 ? [] : [{ cause, key: causeKey(cause), nodes }]
  }),
  ...boundaryAnchors(
    mesh,
    geometry,
    new Map(
      [...boundary.supported].map(([face, support]) => [
        face,
        { kind: "supportBoundary", face, support },
      ]),
    ),
  ),
  ...boundaryAnchors(
    mesh,
    geometry,
    new Map([...boundary.loaded].map((face) => [face, { kind: "loadBoundary", face }])),
  ),
  ...boundaryAnchors(
    mesh,
    geometry,
    new Map([...boundary.tied].map((face) => [face, { kind: "bondBoundary", face }])),
  ),
  ...boundaryAnchors(
    mesh,
    geometry,
    new Map([...boundary.contact].map((face) => [face, { kind: "contactBoundary", face }])),
  ),
  ...patchAnchors(mesh, geometry, boundary.patches),
  ...connectorAnchors(mesh, geometry, boundary.connectors),
]

/** Where a connector's rigid hold ends: a whole face's edges, or a bearing ring's two circles. */
const connectorAnchors = (
  mesh: VolumeMesh,
  geometry: LoadedGeometry,
  held: readonly ConnectorBoundary[],
): FeatureAnchor[] =>
  held.flatMap((c, i) => {
    const cause: SpotCause = { kind: "connectorBoundary", face: c.face, edge: c.edge }
    const { ring } = c
    if (ring === null)
      return boundaryAnchors(mesh, geometry, new Map([[c.face, cause]])).map((a) => ({
        ...a,
        key: `${a.key}:${i}`,
      }))
    const tolerance = 1e-4 * geometry.diagonal + 1e-3 * ring.outer
    const nodes = (mesh.faceNodeSets[c.face] ?? []).filter((n) => {
      const d = sub(nodeAt(mesh, n), ring.centre)
      const r = Math.hypot(...sub(d, scale(ring.normal, dot(d, ring.normal))))
      return Math.abs(r - ring.outer) <= tolerance || Math.abs(r - ring.inner) <= tolerance
    })
    return nodes.length === 0 ? [] : [{ cause, key: `${causeKey(cause)}:ring${i}`, nodes }]
  })

/** The features whose zone holds `p`: within their exclusion distance, or a few elements. */
const zonesAt = (
  mesh: VolumeMesh,
  anchors: readonly FeatureAnchor[],
  p: Vec3,
  globalSize: number,
  exclusionOf: ExclusionOf,
): readonly FeatureAnchor[] =>
  anchors.filter(
    (a) =>
      distanceToNodes(mesh, a.nodes, p) <=
      Math.max(IN_ZONE_SIZES * globalSize, exclusionOf(a.cause)),
  )

/** The feature `p` sits on (the nearest, the first of equals), or null if it sits on none. */
const featureUnder = (
  mesh: VolumeMesh,
  anchors: readonly FeatureAnchor[],
  p: Vec3,
  localSize: number,
): FeatureAnchor | null => {
  const under = anchors
    .map((anchor) => ({ anchor, d: distanceToNodes(mesh, anchor.nodes, p) }))
    .filter(({ d }) => d <= ON_FEATURE_SIZES * localSize)
  const [first, ...rest] = under
  return first === undefined ? null : rest.reduce((b, x) => (x.d < b.d ? x : b), first).anchor
}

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
 * and once a spot sits on a sharp edge or boundary no other spot is taken in its zone, so one long
 * singular edge cannot use up every slot and hide another hot spot. A spot's cause is the feature
 * it sits on; a spot only near a feature has none, and leaves the feature to a spot on it.
 * Past MAX_SPOTS or SPOT_FLOOR, a spot that ties the weakest one taken is taken too: a mirror image
 * of the last spot is never left out because the mesh read it a little lower. A place that does not
 * stand out from the surface (SPOT_CONTRAST) is never a spot, whatever it ties.
 */
const findHotSpots = (
  mesh: VolumeMesh,
  vonMises: SettledField,
  globalSize: number,
  anchors: readonly FeatureAnchor[],
  geometry: LoadedGeometry,
  exclusionOf: ExclusionOf,
): readonly HotSpot[] => {
  const skin = strongestFirst(mesh, vonMises, new Set(mesh.surfaceTriangles))
  const peak = vonMises[skin[0] ?? 0] ?? 0
  if (!(peak > 0)) return []
  const typical = vonMises[skin[Math.floor(skin.length / 2)] ?? 0] ?? 0
  const standsOut = SPOT_CONTRAST * typical
  const floor = Math.max(SPOT_FLOOR * peak, standsOut)
  const picked: {
    node: number
    at: Vec3
    localSize: number
    on: FeatureAnchor | null
    /** Faces of the places this spot stood in for: they tied it within its cluster. */
    also: Set<FaceId>
  }[] = []
  /** The weakest spot taken within MAX_SPOTS and the floor; null while there is room. */
  let last: number | null = null
  for (const node of skin) {
    const value = vonMises[node] ?? 0
    if (value <= standsOut) break
    if (last === null && (value <= floor || picked.length >= MAX_SPOTS))
      last = picked.length === 0 ? 0 : (vonMises[picked.at(-1)?.node ?? 0] ?? 0)
    if (last !== null && !(last > 0 && ties(value, last))) break
    const at = nodeAt(mesh, node)
    const near = picked.find(
      (p) =>
        Math.hypot(p.at[0] - at[0], p.at[1] - at[1], p.at[2] - at[2]) <= CLUSTER_SIZES * globalSize,
    )
    const taken = new Set(picked.flatMap((p) => (p.on === null ? [] : [p.on.key])))
    const inTaken = () =>
      zonesAt(mesh, anchors, at, globalSize, exclusionOf).some((a) => taken.has(a.key))
    if (near !== undefined) {
      // A smooth spot stands for its cluster: a place in it that ties the spot (the other face of
      // a thin wall) is refined with it, so which of the two a mesh reads higher changes nothing.
      if (near.on === null && ties(value, vonMises[near.node] ?? 0) && !inTaken())
        for (const f of refinementFaces(mesh, geometry, at, near.localSize)) near.also.add(f)
      continue
    }
    if (inTaken()) continue
    const localSize = elementSizeAround(mesh, node, globalSize)
    const on = featureUnder(mesh, anchors, at, localSize)
    picked.push({ node, at, localSize, on, also: new Set() })
  }
  return picked.map(({ node, at, localSize, on, also }) => ({
    at,
    vonMises: vonMises[node] ?? 0,
    localSize,
    faces: [...new Set([...refinementFaces(mesh, geometry, at, localSize), ...also])],
    cause: on?.cause ?? null,
  }))
}

/**
 * The check's re-solve may have at most this many times the first mesh's nodes. A direct solver's
 * time grows as about nodes^1.2–1.4, so the re-solve costs at most about 2.5× the first solve.
 */
export const RESOLVE_NODE_FACTOR = 2

/** The mesh plan for the check: the original plan plus each spot's refinement (`checkSize`). */
const refinedPlan = (plan: MeshPlan, spots: readonly HotSpot[]): MeshPlan => ({
  // The same size and patches: the re-solve must apply every support and load as the first did.
  ...plan,
  refinements: [
    ...plan.refinements,
    ...spots.flatMap((s): Refinement[] =>
      s.ball !== undefined
        ? [{ by: "around", around: { center: s.at, radius: s.ball }, size: checkSize(s) }]
        : s.faces.length > 0
          ? [{ by: "faces", faces: s.faces, size: checkSize(s) }]
          : [],
    ),
  ],
})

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
  /** Nodes per mm³ where elements are 1 mm (`nodeDensity`). */
  readonly density: number
}

/**
 * Gmsh's tetrahedra come out with mean edges about this many times the size its field asks for.
 * Fitted with `refinementNodes` to the nodes 31 real re-solve meshes added (test/resolve-meshes.json:
 * geometric mean 1.0); 1.22, measured as the cube root of `nodeDensity` over the nodes per mm³ the
 * field size implies, ignored the zone around the refined face's edges.
 */
const EDGE_PER_FIELD_SIZE = 1.28

const norm = (v: Vec3): number => Math.hypot(v[0], v[1], v[2])

/**
 * Nodes that refining a face (area mm², perimeter mm) to half the element size `edge` (mm, mean
 * edge in the first mesh) adds to a mesh of `density` (`nodeDensity`): under the face and around
 * its edges, wherever the refinement's field is finer than the first mesh's.
 */
export const refinementNodes = (
  face: { readonly area: number; readonly perimeter: number },
  edge: number,
  density: number,
): number => {
  const size = edge / 2
  const first = edge / EDGE_PER_FIELD_SIZE
  return (
    (density / EDGE_PER_FIELD_SIZE ** 3) *
    (refinementCells(face.area, size, first) + refinementEdgeCells(face.perimeter, size, first))
  )
}

/**
 * Nodes that refining a ball of `radius` (mm) to elements of `size` (mm) adds, where the first
 * mesh's elements are `edge` (mm).
 */
const ballRefinementNodes = (
  radius: number,
  size: number,
  edge: number,
  density: number,
): number => {
  const first = edge / EDGE_PER_FIELD_SIZE
  const volume = (4 / 3) * Math.PI * radius ** 3
  return (density / EDGE_PER_FIELD_SIZE ** 3) * volume * Math.max(0, 1 / size ** 3 - 1 / first ** 3)
}

/** Length of each face's boundary, mm: the sum of its edges. */
const perimeters = (geometry: LoadedGeometry): ReadonlyMap<FaceId, number> => {
  const out = new Map<FaceId, number>()
  for (const edge of geometry.index.edges)
    for (const face of edge.faces) out.set(face, (out.get(face) ?? 0) + edge.length)
  return out
}

const CORNER_EDGES = [
  [0, 1],
  [1, 2],
  [2, 0],
  [0, 3],
  [1, 3],
  [2, 3],
] as const

/**
 * Nodes per mm³ of a mesh whose elements are 1 mm: nodes / Σ volume / (mean edge)³ over its
 * elements. A property of the element shape and order, measured on the mesh itself, so it holds
 * wherever the mesh is finer or coarser than its global size.
 */
export const nodeDensity = (mesh: VolumeMesh): number => {
  let cells = 0
  for (let e = 0; e < mesh.elements.length / 10; e++) {
    const corner = (k: number) => nodeAt(mesh, mesh.elements[10 * e + k] ?? 0)
    const p = [corner(0), corner(1), corner(2), corner(3)] as const
    const [a, b, c, d] = p
    const volume = Math.abs(dot(cross(sub(b, a), sub(c, a)), sub(d, a))) / 6
    const edge =
      CORNER_EDGES.reduce((sum, [i, j]) => sum + norm(sub(p[i] ?? a, p[j] ?? a)), 0) /
      CORNER_EDGES.length
    cells += volume / edge ** 3
  }
  return cells > 0 ? mesh.nodes.length / 3 / cells : 0
}

/**
 * What a spot's check decides: whether a feature is excluded from the verdict (a spot on a sharp
 * edge or boundary), only whether the convergence check warns (a smooth spot), or how fine the
 * mesh is where the verdict is read (a ball).
 */
const purpose = (spot: HotSpot): "feature" | "smooth" | "readOut" =>
  spot.ball !== undefined ? "readOut" : spot.cause === null ? "smooth" : "feature"

/**
 * The order the node budget serves purposes in: what the verdict leaves out, then where it is
 * read, then what only warns.
 */
const PRIORITY = ["feature", "readOut", "smooth"] as const

/**
 * Spots cut into ties, in PRIORITY order and strongest first within it: in descending stress
 * order each group runs on while the next spot of its purpose ties the one before it. A budget
 * keeps or drops a group whole. Spots of different purposes never share a group: on a
 * near-uniform field the smooth spots and the balls tie everything, and a fixed bar's root edge,
 * 2% above the rest, must still be checked when they do not fit; mirror-image features (two bolt
 * holes) share one.
 */
const tieGroups = (spots: readonly HotSpot[]): readonly (readonly HotSpot[])[] => {
  const chained = (kind: readonly HotSpot[]): HotSpot[][] => {
    const groups: HotSpot[][] = []
    for (const spot of kind.toSorted(byStress)) {
      const group = groups.at(-1)
      const previous = group?.at(-1)
      if (group !== undefined && previous !== undefined && ties(spot.vonMises, previous.vonMises))
        group.push(spot)
      else groups.push([spot])
    }
    return groups
  }
  return PRIORITY.flatMap((p) => chained(spots.filter((s) => purpose(s) === p)))
}

/** Strongest first; spots that read the same, by place. */
const byStress = (a: HotSpot, b: HotSpot): number =>
  b.vonMises - a.vonMises || comparePlaces(a.at, b.at)

/** A hot spot on the edge of a rigid hold: its stress has no finite value, whatever it reads. */
const surelySingular = (spot: HotSpot): boolean =>
  purpose(spot) === "feature" && isRigidHold(spot.cause)

/**
 * The order tied spots are checked in when not all fit: those surely singular first (leaving one in
 * the results is always wrong), then by place. Which of two tied spots a mesh reads higher is
 * noise; what they are and where is not, so every mesh of the part picks the same ones.
 */
const byNeed = (a: HotSpot, b: HotSpot): number =>
  Number(surelySingular(b)) - Number(surelySingular(a)) || comparePlaces(a.at, b.at)

/**
 * Choose the spots to check so the refined mesh stays within RESOLVE_NODE_FACTOR × the first
 * mesh's nodes: group by group (`tieGroups`), each group of tied spots is checked whole if the
 * estimated added nodes of all checked refinements still fit with it. A group that does not fit
 * whole (a near-uniform field ties everything) is checked a spot at a time in `byNeed` order,
 * never by which of its spots the mesh read higher. A ball whose place lies on a face a checked
 * spot already refines at least as finely is left out: it would add nothing there but a change of
 * size around it (on a plate's refined hole, beside the very point a benchmark probes). A
 * refinement makes the element size at the spot finer (`checkSize`), so it adds nodes only where
 * its field is finer than the first mesh. The estimate is coarse; `withoutWeakest` is the fallback
 * when the real mesh still comes out too large.
 */
export const planCheck = (
  plan: MeshPlan,
  spots: readonly HotSpot[],
  first: FirstMesh,
  geometry: LoadedGeometry,
): CheckPlan => {
  const budget = (RESOLVE_NODE_FACTOR - 1) * first.nodes
  const perimeter = perimeters(geometry)
  /** Per refined face, the smallest element size (mean edge) at a spot on it. */
  const finest = new Map<FaceId, number>()
  const cost = (local: ReadonlyMap<FaceId, number>) =>
    [...local].reduce((sum, [face, edge]) => {
      const shape = {
        area: geometry.faces.get(face)?.area ?? 0,
        perimeter: perimeter.get(face) ?? 0,
      }
      return sum + refinementNodes(shape, edge, first.density)
    }, 0)
  const checked: HotSpot[] = []
  const unchecked: HotSpot[] = []
  let balls = 0
  /** Check `some` if they fit with everything checked so far; whether they did. */
  const fits = (some: readonly HotSpot[]): boolean => {
    const trial = new Map(finest)
    let ball = 0
    for (const spot of some)
      if (spot.ball === undefined)
        for (const face of spot.faces)
          trial.set(face, Math.min(trial.get(face) ?? Infinity, spot.localSize))
      else ball += ballRefinementNodes(spot.ball, checkSize(spot), spot.localSize, first.density)
    if (cost(trial) + balls + ball > budget) return false
    for (const spot of some) checked.push(spot)
    balls += ball
    for (const [face, size] of trial) finest.set(face, size)
    return true
  }
  /** A ball on a face a checked spot already refines to the ball's size or finer (or a tie). */
  const covered = (spot: HotSpot): boolean =>
    spot.ball !== undefined &&
    spot.faces.some((f) => (1 - TIE_BAND) * ((finest.get(f) ?? Infinity) / 2) <= checkSize(spot))
  for (const all of tieGroups(spots)) {
    const group = all.filter((s) => !covered(s))
    if (!fits(group))
      for (const spot of group.toSorted(byNeed)) if (!fits([spot])) unchecked.push(spot)
  }
  const inStressOrder = checked.toSorted(byStress)
  return { plan: refinedPlan(plan, inStressOrder), checked: inStressOrder, unchecked }
}

/**
 * The same check with less in it, for a refined mesh too big to solve: without its weakest group of
 * tied spots, or, once only spots on features are left, without the last of them by `byNeed`. What
 * those decide (what the verdict leaves out) is never given up for being tied to one that did not
 * fit.
 */
export const withoutWeakest = (plan: MeshPlan, check: CheckPlan): CheckPlan => {
  const weakest = tieGroups(check.checked).at(-1) ?? []
  const dropped = weakest.some((s) => purpose(s) === "feature")
    ? weakest.toSorted(byNeed).slice(-1)
    : weakest
  const checked = check.checked.filter((s) => !dropped.includes(s))
  const unchecked = [...check.unchecked, ...dropped].toSorted(byStress)
  return { plan: refinedPlan(plan, checked), checked, unchecked }
}

const dist2To = (mesh: VolumeMesh, i: number, p: Vec3): number => {
  const dx = (mesh.nodes[3 * i] ?? 0) - p[0]
  const dy = (mesh.nodes[3 * i + 1] ?? 0) - p[1]
  const dz = (mesh.nodes[3 * i + 2] ?? 0) - p[2]
  return dx * dx + dy * dy + dz * dz
}

/**
 * Largest nodal value within `radius` of `p`, leaving out every node within `band` of a point of
 * `avoid` (points on features the spot does not sit on).
 */
const peakNear = (
  mesh: VolumeMesh,
  values: Float64Array,
  p: Vec3,
  radius: number,
  avoid: readonly Vec3[],
  band: number,
): number => {
  let value = 0
  const r2 = radius * radius
  const b2 = band * band
  for (let i = 0; i < values.length; i++) {
    if (dist2To(mesh, i, p) > r2 || !((values[i] ?? 0) > value)) continue
    if (avoid.some((q) => dist2To(mesh, i, q) <= b2)) continue
    value = values[i] ?? 0
  }
  return value
}

/**
 * The points of features `spot` does not sit on that come within `band` of its growth ball: the
 * nodes beside them read those features' stress, not the spot's.
 */
const otherFeatures = (
  mesh: VolumeMesh,
  anchors: readonly FeatureAnchor[],
  spot: HotSpot,
  radius: number,
  band: number,
): Vec3[] =>
  anchors.flatMap((a) =>
    distanceToNodes(mesh, a.nodes, spot.at) <= band
      ? []
      : a.nodes.flatMap((n) =>
          dist2To(mesh, n, spot.at) <= (radius + band) ** 2 ? [nodeAt(mesh, n)] : [],
        ),
  )

interface AssessedSpot {
  readonly spot: HotSpot
  readonly before: number
  readonly after: number
  /** (after / before − 1) × 100 */
  readonly growthPct: number
  /** Radius around `spot.at` excluded from the trusted peak when this is a singularity, mm. */
  readonly radius: number
}

/** A spot whose stress has no finite value: its cause is always known, so refining is no answer. */
export interface SingularAssessment extends AssessedSpot {
  readonly kind: "singularity"
  readonly cause: SpotCause
}

/** A spot of finite stress, settled or still changing with the mesh. */
interface FiniteAssessment extends AssessedSpot {
  readonly kind: "unconverged" | "converged"
  /** The feature it sits on; null when the spot is on smooth, free surface. */
  readonly cause: SpotCause | null
}

export type SpotAssessment = SingularAssessment | FiniteAssessment

const isSingular = (a: SpotAssessment): a is SingularAssessment => a.kind === "singularity"

/** A solved mesh, with the features located on it. */
export interface AssessedMesh {
  readonly mesh: VolumeMesh
  readonly vonMises: Float64Array
  readonly anchors: readonly FeatureAnchor[]
}

/**
 * Compare each spot's local peak (within GROWTH_SIZES local element sizes: a test of the mesh, so
 * sized by it) between the first mesh and the refined one, leaving out nodes on features the spot
 * does not sit on. A singular spot's exclusion radius is its feature's exclusion distance, from
 * the geometry.
 */
export const assessSpots = (
  spots: readonly HotSpot[],
  first: AssessedMesh,
  refined: AssessedMesh,
  exclusionOf: ExclusionOf,
): readonly SpotAssessment[] =>
  spots.map((spot): SpotAssessment => {
    const near = GROWTH_SIZES * spot.localSize
    const band = ON_FEATURE_SIZES * spot.localSize
    const peak = (on: AssessedMesh) =>
      peakNear(
        on.mesh,
        on.vonMises,
        spot.at,
        near,
        otherFeatures(on.mesh, on.anchors, spot, near, band),
        band,
      )
    const before = peak(first)
    const after = peak(refined)
    const growth = before > 0 ? after / before - 1 : 0
    const measured = { spot, before, after, growthPct: growth * 100 }
    const cause = spot.cause
    if (cause !== null && (isRigidHold(cause) || growth > GROWTH_LIMIT))
      return { ...measured, kind: "singularity", cause, radius: exclusionOf(cause) }
    const kind = growth <= GROWTH_LIMIT ? "converged" : "unconverged"
    return { ...measured, kind, cause, radius: near }
  })

/**
 * The singular assessments, each feature and each peak once. The trusted-peak spot can land
 * within a few element sizes of a feature another spot already proved singular, outside its
 * exclusion distance but on the same feature, and two spots can read the same local peak: either
 * way it is one singularity, listed by the first (highest) spot. The exclusion is per feature, so
 * merging changes no trusted number.
 */
export const distinctSingular = (
  assessments: readonly SpotAssessment[],
): readonly SingularAssessment[] => {
  const kept: SingularAssessment[] = []
  for (const a of assessments.filter(isSingular)) {
    const same = kept.some(
      (k) =>
        causeKey(a.cause) === causeKey(k.cause) || (a.before === k.before && a.after === k.after),
    )
    if (!same) kept.push(a)
  }
  return kept
}

/**
 * The geometric edge a singular spot's feature runs along: its sharp edge, or the edge of the
 * supported or loaded face nearest the spot. Null for a patch's outline, which no edge follows.
 */
export const singularEdge = (
  mesh: VolumeMesh,
  geometry: LoadedGeometry,
  a: SingularAssessment,
): EdgeId | null => {
  const cause = a.cause
  if (cause.kind === "sharpEdge") return cause.edge
  const nearest = geometry.index.edges
    .filter((e) => e.faces.length === 2 && e.faces.includes(cause.face))
    .flatMap((e) => {
      const [f, g] = e.faces
      if (f === undefined || g === undefined) return []
      return [{ id: e.id, d: distanceToNodes(mesh, sharedNodes(mesh, f, g), a.spot.at) }]
    })
    .toSorted((x, y) => x.d - y.d)[0]
  return nearest !== undefined && nearest.d <= a.radius ? nearest.id : null
}

/** A trusted-peak ball's radius, in local element sizes. */
const PEAK_BALL_SIZES = 2

/**
 * Where the verdict may be read: the trusted peak of the first mesh as it would be if every spot
 * on a sharp edge or boundary proved singular, and every other trusted surface place within
 * GROWTH_LIMIT of it (its mirror image, the other face of a thin wall), each as a spot of its own
 * whose ball the refined mesh makes finer. The check calls a peak that moves by up to GROWTH_LIMIT
 * converged, so any of these places may be where the refined mesh reads the verdict; every
 * trusted surface node among them lies in one of the balls, so the verdict is never read on
 * elements the check left coarse, whichever place the first mesh read highest. On the
 * L-bracket a 5 % band missed the underside beside one hole, which the refined mesh then read
 * as the peak on 1.55 mm elements. The balls are added even where another spot's face refinement
 * reaches: that refinement may be coarser, or may not fit the node budget. Empty when there is
 * no trusted peak.
 */
const trustedPeakSpots = (
  mesh: VolumeMesh,
  vonMises: SettledField,
  spots: readonly HotSpot[],
  anchors: readonly FeatureAnchor[],
  exclusionOf: ExclusionOf,
  globalSize: number,
): readonly HotSpot[] => {
  const provisional = spots.map((spot): SpotAssessment => {
    const measured = { spot, before: 0, after: 0, growthPct: 0 }
    return spot.cause === null
      ? { ...measured, kind: "converged", cause: null, radius: 0 }
      : { ...measured, kind: "singularity", cause: spot.cause, radius: exclusionOf(spot.cause) }
  })
  const zones = exclusionZones(mesh, provisional, anchors)
  const trusted = maskOutside(mesh, zones)
  const peak: Extreme | undefined = spanOver(mesh, vonMises, surfaceNodes(mesh), trusted)?.max
  if (peak === undefined) return []
  // The refined mesh may read any of these as its peak: up to GROWTH_LIMIT counts as converged.
  const contenders = (1 - GROWTH_LIMIT) * peak.value
  const tied = strongestFirst(
    mesh,
    vonMises,
    [...new Set(mesh.surfaceTriangles)].filter(
      (n) => trusted[n] === 1 && (vonMises[n] ?? 0) >= contenders,
    ),
  )
  const balls: HotSpot[] = []
  for (const node of tied) {
    const at = nodeAt(mesh, node)
    const inside = balls.some(
      (b) => Math.hypot(b.at[0] - at[0], b.at[1] - at[1], b.at[2] - at[2]) <= (b.ball ?? 0),
    )
    if (inside) continue
    const localSize = elementSizeAround(mesh, node, globalSize)
    // On a sharp edge or boundary no spot took, it is that feature's spot: it may prove singular.
    const on = featureUnder(mesh, anchors, at, localSize)
    const readOut = readOutDistance(zones, at, localSize)
    balls.push({
      at,
      vonMises: vonMises[node] ?? 0,
      localSize,
      faces: facesNear(mesh, at, ON_FACE_SIZES * localSize).map((f) => f.face),
      ...(readOut === null
        ? { ball: PEAK_BALL_SIZES * localSize }
        : {
            ball: readOut,
            size: Math.min(localSize / 2, readOut / READ_OUT_DIVISIONS),
          }),
      cause: on?.cause ?? null,
    })
  }
  return balls
}

/**
 * Everything the check wants refined: the hot spots, and every place the verdict may be read, so
 * the check compares that number too.
 */
export const spotsToCheck = (
  mesh: VolumeMesh,
  vonMises: Float64Array,
  globalSize: number,
  anchors: readonly FeatureAnchor[],
  geometry: LoadedGeometry,
  exclusionOf: ExclusionOf,
): readonly HotSpot[] => {
  const field = settle(vonMises)
  const hot = findHotSpots(mesh, field, globalSize, anchors, geometry, exclusionOf)
  if (hot.length === 0) return []
  return [...hot, ...trustedPeakSpots(mesh, field, hot, anchors, exclusionOf, globalSize)]
}

/**
 * Elements across an exclusion distance where the verdict is read at a zone's edge. There the
 * stress still falls off the singular edge on the scale of the distance itself (0.4 t), so the
 * elements must be small against it, not against the first mesh: at half the first mesh's 2 mm
 * the L-bracket's tied places beside its bolt holes read 54.25 and 55.45 MPa on two numberings
 * of one part (2.2 %), and at 0.35–0.5 mm they agree within 0.6 %. The ball reaches one distance
 * about the place, from the singular edge to as far again outside the zone.
 */
const READ_OUT_DIVISIONS = 4

/**
 * The exclusion distance of the zone whose edge `at` lies on (within `localSize`), the smallest if
 * several: the verdict read there is read at that distance from a singular edge. Null elsewhere.
 */
const readOutDistance = (
  zones: readonly ExclusionZone[],
  at: Vec3,
  localSize: number,
): number | null => {
  const radii = zones.flatMap((zone) => {
    const gap =
      Math.min(...zone.centres.map((c) => Math.hypot(c[0] - at[0], c[1] - at[1], c[2] - at[2]))) -
      zone.radius
    return gap <= localSize ? [zone.radius] : []
  })
  return radii.length === 0 ? null : Math.min(...radii)
}

/**
 * 1 for trusted nodes, 0 for nodes within an assessment's radius of a singular feature. The
 * whole feature is excluded (every node near that sharp edge or boundary), not only the spot:
 * a singular edge is singular along its length.
 */
/**
 * How close a face must be to a trusted point to count as touching it when the point is named:
 * the element size, but well inside the smallest exclusion distance, so a trusted point is never
 * named after a singular edge the results leave out.
 */
export const trustedNamingTolerance = (
  globalSize: number,
  assessments: readonly SpotAssessment[],
): number => Math.min(globalSize, ...assessments.filter(isSingular).map((a) => a.radius / 2))

export const trustedMask = (
  mesh: VolumeMesh,
  assessments: readonly SpotAssessment[],
  anchors: readonly FeatureAnchor[],
): Uint8Array => maskOutside(mesh, exclusionZones(mesh, assessments, anchors))

/**
 * An excluded region as a place: every point within `radius` of one of `centres` (the singular
 * feature's nodes on the mesh it was found on). Geometric, so it applies to any mesh of the part.
 */
export interface ExclusionZone {
  readonly assessment: SingularAssessment
  readonly centres: readonly Vec3[]
  readonly radius: number
}

/** The excluded regions of the singular spots with a cause, located on `mesh`. */
export const exclusionZones = (
  mesh: VolumeMesh,
  assessments: readonly SpotAssessment[],
  anchors: readonly FeatureAnchor[],
): readonly ExclusionZone[] =>
  assessments.filter(isSingular).flatMap((a) => {
    const key = causeKey(a.cause)
    const anchor = anchors.find((f) => f.key === key)
    const centres = anchor === undefined ? [] : anchor.nodes.map((n) => nodeAt(mesh, n))
    return [
      { assessment: a, centres: centres.length === 0 ? [a.spot.at] : centres, radius: a.radius },
    ]
  })

/** 1 per node of `mesh` inside `zone`, else 0. */
export const insideZone = (mesh: VolumeMesh, zone: ExclusionZone): Uint8Array => {
  const count = mesh.nodes.length / 3
  const inside = new Uint8Array(count)
  const r2 = zone.radius * zone.radius
  for (let i = 0; i < count; i++) {
    const x = mesh.nodes[3 * i] ?? 0
    const y = mesh.nodes[3 * i + 1] ?? 0
    const z = mesh.nodes[3 * i + 2] ?? 0
    for (const c of zone.centres) {
      const dx = x - c[0]
      const dy = y - c[1]
      const dz = z - c[2]
      if (dx * dx + dy * dy + dz * dz <= r2) {
        inside[i] = 1
        break
      }
    }
  }
  return inside
}

/** 1 per node of `mesh` outside every zone: the trusted nodes, on any mesh of the part. */
export const maskOutside = (mesh: VolumeMesh, zones: readonly ExclusionZone[]): Uint8Array => {
  const mask = new Uint8Array(mesh.nodes.length / 3).fill(1)
  for (const zone of zones) {
    const inside = insideZone(mesh, zone)
    for (let i = 0; i < mask.length; i++) if (inside[i] === 1) mask[i] = 0
  }
  return mask
}
