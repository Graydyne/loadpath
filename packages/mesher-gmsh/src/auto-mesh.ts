import type { MeshPreset } from "@loadpath/contracts"
import { wallFaces } from "./thin-walls.ts"
import type { Box, FaceId, FaceInfo, FaceRefinement, Refinement } from "./types.ts"

/*
 * The automatic mesh: a global size from the part, and local refinement on small round features
 * and thin walls.
 *
 * A small hole used to shrink the global size to half its diameter, so one 2.5 mm hole made a 220 mm
 * bracket a uniform 1.3 mm mesh of a million elements. Now the global size comes from the part
 * alone (bounding-box diagonal / 40), and each hole or inside fillet smaller than it is refined on
 * its own faces to its radius: the two elements across that the old rule gave the whole part.
 *
 * A wall thinner than two elements (a 5 mm plate at 3.6 mm) is refined on its two faces to half
 * its thickness, so quadratic elements resolve its bending: two through the thickness at least.
 * The walls come from the face index (thin-walls.ts).
 *
 * The element budget bounds the whole mesh, refinements included: AUTO_ELEMENT_BUDGET quadratic
 * tetrahedra, estimated from the part's volume. 150k C3D10 is about 220k nodes, which PaStiX
 * (LDL^T) factors in at most 6 GB (`estimatePastixBytes` in solver-calculix), so `chooseSolver`
 * keeps PaStiX within its 60% share of RAM on a 16 GB machine, and the singularity re-solve (at
 * most 2x the nodes, at most 11 GB) on a 24 GB one. The bulk alone never reaches it: at diagonal / 40
 * a part of volume V has DENSITY · V · 40³ / diagonal³ elements, at most 74k (a cube has the
 * largest V / diagonal³), so the budget only limits how far small features are refined.
 */

export const AUTO_ELEMENT_BUDGET = 150_000
/** The global size: bounding-box diagonal / 40. */
const AUTO_DIVISIONS = 40
const PRESET_FACTOR: Readonly<Record<MeshPreset, number>> = {
  coarse: 2,
  auto: 1,
  fine: 0.5,
}
/**
 * Gmsh's Delaunay tetrahedra per mm³ at a 1 mm size (elements ≈ DENSITY · volume / size³). Measured
 * 4.7 to 10.5 on the examples at their auto size. Curvature sizing on thin-walled parts adds far
 * more (SimJEB bracket 185: 14k estimated, 122k meshed), which this estimate does not see.
 */
const ELEMENT_DENSITY = 6
/**
 * Lower bounds tried, in turn, on the local sizes (as fractions of the global size) until the
 * refinements fit the budget: tiny fillets are refined less, never the whole part coarser.
 */
const FLOOR_FRACTIONS = [0, 0.1, 0.2, 0.3, 0.5, 0.7] as const
/** Local sizes are rounded to hundredths of a mm. */
const PER_MM = 100

export interface AutoMesh {
  /** mm */
  readonly globalSize: number
  /** At most one per octave below the global size, finest first. */
  readonly refinements: readonly FaceRefinement[]
  /** Estimated elements of the whole mesh. */
  readonly estimatedElements: number
}

/** What auto sizing reads of a part: its bodies and faces, as the geometry index has them. */
export interface AutoMeshPart {
  readonly bodies: readonly { readonly bbox: Box; readonly volume: number }[]
  readonly faces: readonly FaceInfo[]
}

const diagonalOf = (boxes: readonly Box[]): number => {
  const span = [0, 1, 2].map(
    (i) =>
      Math.max(...boxes.map((b) => b.max[i] ?? 0)) - Math.min(...boxes.map((b) => b.min[i] ?? 0)),
  )
  return Math.hypot(...span)
}

const bulkElements = (volume: number, size: number): number =>
  (ELEMENT_DENSITY * volume) / size ** 3

/**
 * What refining a face of `area` (mm²) to `size` adds to a mesh of global size `global`, in cells
 * of 1 mm size (multiply by a density in elements or nodes per mm³ at 1 mm). The mesher's field is
 * `size` out to `size` from the face, then grows linearly back to `global` at
 * `size + 3 (global − size)` (mesh_step.py `ramp`); this integrates 1/size³ − 1/global³ over that
 * zone on one side of the face.
 */
export const refinementCells = (area: number, size: number, global: number): number => {
  if (!(size < global)) return 0
  const core = size * (1 / size ** 3 - 1 / global ** 3)
  const ramp = 3 * (1 / (2 * size ** 2) - 1 / (2 * global ** 2) - (global - size) / global ** 3)
  return area * (core + ramp)
}

/**
 * What the same field adds around the edges of the face, per `length` (mm) of its boundary: the
 * distance field also reaches past each edge, over a quarter disc of radius
 * `size + 3 (global − size)` (refinementCells covers the zone straight under the face).
 */
export const refinementEdgeCells = (length: number, size: number, global: number): number => {
  if (!(size < global)) return 0
  const reach = 3 * global - 2 * size
  const core = ((size * size) / 2) * (1 / size ** 3 - 1 / global ** 3)
  const ramp = 3 * (2 / size - 3 / global + size / global ** 2)
  const outer = (reach * reach - size * size) / (2 * global ** 3)
  return length * (Math.PI / 2) * (core + ramp - outer)
}

/** A face that needs a finer mesh than the global size, and what refining it costs. */
interface LocalFeature {
  readonly id: FaceId
  /** mm: the size it asks for. */
  readonly size: number
  /** Cells (see refinementCells) that refining it to `size` adds at global size `global`. */
  readonly cells: (size: number, global: number) => number
}

/**
 * Concave cylinders and spheres (holes, inside fillets): where stress concentrates, by an amount
 * that depends on the radius. A convex round concentrates nothing; curvature sizing still follows
 * its shape.
 */
const concaveRounds = (faces: readonly FaceInfo[]): LocalFeature[] =>
  faces.flatMap((f) =>
    (f.kind === "cylinder" || f.kind === "sphere") && f.concave && f.radius > 0
      ? [{ id: f.id, size: f.radius, cells: (s, g) => refinementCells(f.area, s, g) }]
      : [],
  )

/**
 * The faces of walls, at half the wall's thickness. Each face pays for its half of the wall,
 * which the refinement fills, and for a one-sided zone where it reaches past the opposing face.
 */
const thinWalls = (faces: readonly FaceInfo[]): LocalFeature[] =>
  wallFaces(faces).map((w) => ({
    id: w.id,
    size: w.thickness / 2,
    cells: (s, g) =>
      s < g
        ? (w.overlap * w.thickness * (1 / s ** 3 - 1 / g ** 3)) / 2 +
          refinementCells(w.area - w.overlap, s, g)
        : 0,
  }))

/**
 * Faces grouped by octave of their size below the global size, each group at its smallest size:
 * never coarser than a face's own size, at most 2x finer. Gmsh evaluates every refinement field at
 * every point it meshes, so one field per distinct radius (nine on SimJEB bracket 0) made each 2D
 * mesh six times slower than one field.
 */
const localRefinements = (
  features: readonly LocalFeature[],
  global: number,
  floor: number,
): { refinements: FaceRefinement[]; elements: number } => {
  const octaves = new Map<number, { size: number; faces: LocalFeature[] }>()
  for (const face of features) {
    const size = Math.round(Math.max(face.size, floor) * PER_MM) / PER_MM
    if (!(size > 0 && size < global)) continue
    const octave = Math.floor(Math.log2(global / size))
    const group = octaves.get(octave) ?? { size, faces: [] }
    octaves.set(octave, { size: Math.min(group.size, size), faces: [...group.faces, face] })
  }
  const groups = [...octaves.values()].toSorted((a, b) => a.size - b.size)
  return {
    refinements: groups.map((g) => ({
      by: "faces",
      faces: g.faces.map((f) => f.id),
      size: g.size,
    })),
    elements: groups.reduce(
      (sum, g) =>
        sum + g.faces.reduce((cells, f) => cells + ELEMENT_DENSITY * f.cells(g.size, global), 0),
      0,
    ),
  }
}

/**
 * The mesh for a size preset: global size = factor × diagonal / 40, and every concave cylinder or
 * sphere face whose radius is below it refined to its radius, and every face of a wall thinner
 * than two elements refined to half the wall's thickness, with the lowest floor from
 * FLOOR_FRACTIONS that keeps the whole mesh within the budget (none if even the highest does not).
 */
export const autoMesh = (part: AutoMeshPart, preset: MeshPreset): AutoMesh => {
  const volume = part.bodies.reduce((sum, b) => sum + b.volume, 0)
  const globalSize =
    (PRESET_FACTOR[preset] * diagonalOf(part.bodies.map((b) => b.bbox))) / AUTO_DIVISIONS
  const bulk = bulkElements(volume, globalSize)
  // The budget scales with the preset as the bulk does: "fine" asked for 8x the elements.
  const budget = AUTO_ELEMENT_BUDGET / PRESET_FACTOR[preset] ** 3
  const features = [...concaveRounds(part.faces), ...thinWalls(part.faces)]
  const chosen = FLOOR_FRACTIONS.map((fraction) =>
    localRefinements(features, globalSize, fraction * globalSize),
  ).find((local) => bulk + local.elements <= budget) ?? { refinements: [], elements: 0 }
  return {
    globalSize,
    refinements: chosen.refinements,
    estimatedElements: Math.round(bulk + chosen.elements),
  }
}

/**
 * A rule the size field would break at a study factor (spec 33 §3.2): the mesh is then not
 * refined systematically, and the study refuses it rather than report an order from it.
 */
export type SizeClamp =
  | {
      readonly kind: "thinWall"
      readonly face: FaceId
      /** mm */
      readonly thickness: number
      /** mm: the scaled size on the wall's face. */
      readonly size: number
    }
  | { readonly kind: "budget"; readonly elements: number; readonly budget: number }

/** The size a plan asks for on a face: its finest face refinement, else the global size. */
const sizeOnFace = (
  plan: { readonly globalSize: number; readonly refinements: readonly Refinement[] },
  face: FaceId,
): number =>
  Math.min(
    plan.globalSize,
    ...plan.refinements.flatMap((r) =>
      r.by === "faces" && r.faces.includes(face) ? [r.size] : [],
    ),
  )

/**
 * The largest size, in wall thicknesses, that still makes one quadratic element through a wall:
 * its corners on the two faces and its mid-side nodes in the middle. Larger elements can only lie
 * flattened across the wall. (Not 1: the thin-wall rule sizes a wall's faces at half its thickness,
 * so any study factor above 2 would refuse every wall it refined.)
 */
const ONE_ELEMENT_THROUGH = 2

/**
 * The rules `plan` × `factor` would break: a wall left without a quadratic element through it (a
 * size above that on its face that only the factor made so) and, for a finer factor, an estimate
 * above the element budget.
 */
export const sizeFactorClamps = (
  part: AutoMeshPart,
  plan: { readonly globalSize: number; readonly refinements: readonly Refinement[] },
  factor: number,
  estimatedElements: number,
): readonly SizeClamp[] => {
  const walls = wallFaces(part.faces).flatMap((w): SizeClamp[] => {
    const size = sizeOnFace(plan, w.id)
    return size <= ONE_ELEMENT_THROUGH * w.thickness &&
      size * factor > ONE_ELEMENT_THROUGH * w.thickness
      ? [{ kind: "thinWall", face: w.id, thickness: w.thickness, size: size * factor }]
      : []
  })
  const budget: SizeClamp[] =
    factor < 1 && estimatedElements > AUTO_ELEMENT_BUDGET
      ? [{ kind: "budget", elements: estimatedElements, budget: AUTO_ELEMENT_BUDGET }]
      : []
  return [...walls, ...budget]
}
