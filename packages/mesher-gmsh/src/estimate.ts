import { refinementCells } from "./auto-mesh.ts"
import type { Box, FaceId, MesherError, Refinement, Vec3 } from "./types.ts"

/*
 * How large a mesh will be, and how much memory Gmsh needs to make it, before it is made.
 *
 * Calibrated on test/mesh-memory.json: the mesh helper run alone on the benchmark parts and the
 * examples, 4k to 833k quadratic tetrahedra, with its peak memory footprint (macOS phys_footprint,
 * which counts compressed and swapped pages; the resident set leaves them out).
 *
 * Elements: ELEMENTS_PER_CELL · V / h³ + ELEMENTS_PER_FACE_CELL · A / h² for a part of volume V
 * and surface area A at global size h, fitted (minimax) to the 25 runs without refinement. The
 * surface term is the thin plates (ss-plate-pressure, a 5 mm plate at 1.67 mm: 8.5 elements per
 * V / h³ where a solid has 4.2). Refinements add the same density over the zone their field
 * covers (`refinementCells`; a ball, its sphere and ramp inside the part's box). The estimate is
 * 0.78x to 1.29x of what Gmsh made on all 31 runs, the 5 with refinement included.
 * Curvature sizing on real CAD with many small fillets can add more than this sees (SimJEB
 * bracket 185 meshed at 9x the bulk estimate); the helper's element cap and the process memory
 * cap stop what the estimate misses.
 *
 * Memory: MESHER_BASE_BYTES + BYTES_PER_ELEMENT per element, an upper envelope of the measured
 * peaks: 1.0 to 1.4 kB per element above the 55 MB an empty helper holds (833k elements peaked at
 * 1.09 GB). On the estimated element count it is 1.1x to 2.4x the measured peak.
 */
export const ELEMENTS_PER_CELL = 4.65
const ELEMENTS_PER_FACE_CELL = 2.5
const NODES_PER_ELEMENT = 1.6
const MESHER_BASE_BYTES = 60e6
const BYTES_PER_ELEMENT = 1400

/** What the estimate reads of a part: its bodies and its faces' areas (a GeometryIndex). */
export interface MeasuredPart {
  readonly bodies: readonly { readonly volume: number; readonly bbox: Box }[]
  readonly faces: readonly { readonly id: FaceId; readonly area: number }[]
}

export interface MeshSizing {
  /** mm */
  readonly globalSize: number
  readonly refinements: readonly Refinement[]
}

/**
 * The sizing a request's `sizeFactor` makes: every size multiplied, or, inside a `sizeBall`, the
 * finest size asked for multiplied there (an upper estimate of the ball's elements).
 */
export const scaledSizing = (
  sizing: MeshSizing & {
    readonly sizeFactor?: number
    readonly sizeBall?: {
      readonly center: readonly [number, number, number]
      readonly radius: number
    }
  },
): MeshSizing => {
  const factor = sizing.sizeFactor ?? 1
  if (factor === 1) return sizing
  if (sizing.sizeBall === undefined)
    return {
      globalSize: sizing.globalSize * factor,
      refinements: sizing.refinements.map((r) => ({ ...r, size: r.size * factor })),
    }
  const finest = Math.min(sizing.globalSize, ...sizing.refinements.map((r) => r.size))
  return {
    globalSize: sizing.globalSize,
    refinements: [
      ...sizing.refinements,
      { by: "around", around: sizing.sizeBall, size: finest * factor },
    ],
  }
}

export interface MeshEstimate {
  readonly elements: number
  readonly nodes: number
  /** Peak memory footprint of the mesh helper making it. */
  readonly bytes: number
}

/**
 * Cells (elements per unit density) a ball refinement adds inside the part's bounding box: size
 * `size` out to `radius`, then growing a third of a mm per mm back to `global` (ball_field.py).
 * Summed on a grid over the part of the ball and its ramp inside the box, so a ball on a corner
 * counts the eighth of it that the part can hold.
 */
const ballCells = (
  around: { readonly center: readonly number[]; readonly radius: number },
  size: number,
  global: number,
  box: Box,
): number => {
  if (!(size < global)) return 0
  const reach = around.radius + 3 * (global - size)
  const lo = [0, 1, 2].map((i) => Math.max((around.center[i] ?? 0) - reach, box.min[i] ?? 0))
  const hi = [0, 1, 2].map((i) => Math.min((around.center[i] ?? 0) + reach, box.max[i] ?? 0))
  const steps = 48
  const step = [0, 1, 2].map((i) => ((hi[i] ?? 0) - (lo[i] ?? 0)) / steps)
  if (step.some((d) => !(d > 0))) return 0
  const cellVolume = (step[0] ?? 0) * (step[1] ?? 0) * (step[2] ?? 0)
  let cells = 0
  for (let i = 0; i < steps; i++)
    for (let j = 0; j < steps; j++)
      for (let k = 0; k < steps; k++) {
        const r = Math.hypot(
          (lo[0] ?? 0) + (i + 0.5) * (step[0] ?? 0) - (around.center[0] ?? 0),
          (lo[1] ?? 0) + (j + 0.5) * (step[1] ?? 0) - (around.center[1] ?? 0),
          (lo[2] ?? 0) + (k + 0.5) * (step[2] ?? 0) - (around.center[2] ?? 0),
        )
        if (r > reach) continue
        const h = r <= around.radius ? size : Math.min(global, size + (r - around.radius) / 3)
        cells += cellVolume * (1 / h ** 3 - 1 / global ** 3)
      }
  return cells
}

/** The box around every body. */
const along = (f: (i: 0 | 1 | 2) => number): Vec3 => [f(0), f(1), f(2)]

const boxOf = (bodies: MeasuredPart["bodies"]): Box => ({
  min: along((i) => Math.min(...bodies.map((b) => b.bbox.min[i]))),
  max: along((i) => Math.max(...bodies.map((b) => b.bbox.max[i]))),
})

/** Elements, nodes and peak mesher memory of meshing `part` at `sizing`. */
export const estimateMesh = (part: MeasuredPart, sizing: MeshSizing): MeshEstimate => {
  const h = sizing.globalSize
  const volume = part.bodies.reduce((sum, b) => sum + b.volume, 0)
  const area = part.faces.reduce((sum, f) => sum + f.area, 0)
  const areaOf = new Map(part.faces.map((f) => [f.id, f.area]))
  const bulk = (ELEMENTS_PER_CELL * volume) / h ** 3 + (ELEMENTS_PER_FACE_CELL * area) / h ** 2
  const local = sizing.refinements.reduce((sum, r) => {
    // A refinement cannot add more than filling the whole part at its size.
    const most = volume * (1 / r.size ** 3 - 1 / h ** 3)
    const cells =
      r.by === "faces"
        ? refinementCells(
            r.faces.reduce((a, f) => a + (areaOf.get(f) ?? 0), 0),
            r.size,
            h,
          )
        : ballCells(r.around, r.size, h, boxOf(part.bodies))
    return sum + ELEMENTS_PER_CELL * Math.max(0, Math.min(cells, most))
  }, 0)
  const elements = Math.round(bulk + local)
  return {
    elements,
    nodes: Math.round(NODES_PER_ELEMENT * elements),
    bytes: MESHER_BASE_BYTES + BYTES_PER_ELEMENT * elements,
  }
}

/** The most elements a mesher held to `bytes` of memory can make. */
const elementsWithin = (bytes: number): number =>
  Math.max(0, Math.floor((bytes - MESHER_BASE_BYTES) / BYTES_PER_ELEMENT))

/**
 * A mesh run's memory cap: three times its estimate (and at least 2 GB, which a large STEP file
 * takes to load whatever the mesh size), never above the machine's cap for a tool.
 */
const CAP_OVER_ESTIMATE = 3
const CAP_FLOOR_BYTES = 2e9

export interface MeshLimits {
  /** Memory the mesh helper may hold before it is killed. */
  readonly memoryLimitBytes: number
  /** Elements the helper may make before it stops (its own guard, inside Gmsh). */
  readonly maxElements: number
}

export const meshLimits = (estimate: MeshEstimate | null, machineBytes: number): MeshLimits => {
  const memoryLimitBytes =
    estimate === null
      ? machineBytes
      : Math.min(machineBytes, Math.max(CAP_OVER_ESTIMATE * estimate.bytes, CAP_FLOOR_BYTES))
  return { memoryLimitBytes, maxElements: elementsWithin(memoryLimitBytes) }
}

const gb = (bytes: number): string => `${(bytes / 1e9).toFixed(bytes < 10e9 ? 1 : 0)} GB`
const count = (n: number): string =>
  n >= 1e9
    ? `${Number((n / 1e9).toPrecision(2))} billion`
    : n >= 1e6
      ? `${Number((n / 1e6).toPrecision(2))} million`
      : `${Math.round(n / 1000)} thousand`

/**
 * A global size, rounded to two figures, whose mesh needs about half of `budgetBytes`: elements
 * scale as 1 / h³ with the global size.
 */
export const sizeThatFits = (
  estimate: MeshEstimate,
  sizing: MeshSizing,
  budgetBytes: number,
): number => {
  const target = Math.max(1, elementsWithin(budgetBytes / 2))
  const size = sizing.globalSize * Math.cbrt(estimate.elements / target)
  return Number(size.toPrecision(2))
}

/**
 * Null when the estimate fits in `budgetBytes` (the machine's cap for a tool, `machineToolMemoryLimit`),
 * otherwise the MeshTooLarge error: the estimated elements and memory, and the global size that fits.
 */
export const meshTooLarge = (
  part: MeasuredPart,
  sizing: MeshSizing,
  budgetBytes: number,
): MesherError | null => {
  const estimate = estimateMesh(part, sizing)
  if (estimate.bytes <= budgetBytes) return null
  const coarser = sizeThatFits(estimate, sizing, budgetBytes)
  const refined = sizing.refinements.length > 0
  return {
    _tag: "MesherError",
    code: "MeshTooLarge",
    message:
      `This mesh would have about ${count(estimate.elements)} elements and need about ` +
      `${gb(estimate.bytes)} of memory to make, more than the ${gb(budgetBytes)} this computer ` +
      `can give it, so it was not started.`,
    fix: refined
      ? `Use a coarser global size (about ${coarser} mm or more) and fewer or larger local refinements, ` +
        "refining only where the stress matters."
      : `Use a coarser global size (about ${coarser} mm or more) and refine locally where the ` +
        "stress matters (mesh.refine on those faces or around a point) instead of shrinking the whole mesh.",
  }
}
