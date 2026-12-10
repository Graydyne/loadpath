import type { LinearSolverName } from "@loadpath/contracts"

/**
 * Input and output types of the CalculiX adapter. Units: mm, N, MPa, tonne/mm³, s.
 * Node and element indices are 0-based (the deck writer adds 1).
 */

export type Vec3 = readonly [number, number, number]

export interface Axis {
  readonly origin: Vec3
  /** Need not be unit length; must be non-zero. */
  readonly direction: Vec3
}

/** [element index, CalculiX local face 1..4] (F1 = 1-2-3, F2 = 1-4-2, F3 = 2-4-3, F4 = 3-4-1). */
export type ElementFace = readonly [number, number]

/** C3D10 mesh: xyz per node; 10 node indices per element in CalculiX order. */
export interface SolverMesh {
  readonly nodes: Float64Array
  readonly elements: Uint32Array
}

export interface Material {
  /** Young's modulus, MPa */
  readonly E: number
  /** Poisson's ratio, in (-1, 0.5) */
  readonly nu: number
  /** tonne/mm³ (steel: 7.85e-9) */
  readonly density: number
}

/**
 * What the elements are made of: one material for all of them, or a table and each element's
 * index into it (two or more materials, an assembly's bodies). There is no single `material`
 * field, so no code path can give one material to a multi-material mesh by accident.
 */
export type SolverMaterials =
  | { readonly all: Material }
  | {
      readonly table: readonly [Material, Material, ...Material[]]
      /** Per element, its material's index in `table`. */
      readonly ofElement: Uint16Array
    }

export type Support =
  /** All displacement components zero. */
  | { readonly kind: "fixed"; readonly nodes: readonly number[] }
  /** Zero displacement along `normal`; free in the plane. Any orientation. */
  | { readonly kind: "sliding"; readonly nodes: readonly number[]; readonly normal: Vec3 }
  /** Cylinder pin: radial and axial displacement zero, free to turn about the axis. */
  | { readonly kind: "pinned"; readonly nodes: readonly number[]; readonly axis: Axis }

export type Load =
  /** Total force spread as a uniform traction over the faces (consistent nodal loads). N. */
  | { readonly kind: "faceForce"; readonly faces: readonly ElementFace[]; readonly total: Vec3 }
  /** Pressure normal to the faces, positive pushing into the material. MPa. */
  | { readonly kind: "pressure"; readonly faces: readonly ElementFace[]; readonly value: number }
  /** Acceleration of gravity, mm/s² (9.81 m/s² downward = [0, 0, -9810]). */
  | { readonly kind: "gravity"; readonly accel: Vec3 }
  /**
   * Pin bearing on a hole: contact pressure p(θ) = p0·cos θ over the half of the hole facing
   * `total`, with a resultant of exactly `total`, also on part of a hole. `total` must be
   * perpendicular to the axis. N.
   */
  | {
      readonly kind: "bearing"
      readonly faces: readonly ElementFace[]
      readonly total: Vec3
      readonly axis: Axis
    }
  /**
   * Force (and optional moment) at `point`, transferred to the faces like a distributing
   * coupling: the face nodes share it in proportion to their tributary area. N, N·mm.
   */
  | {
      readonly kind: "remote"
      readonly faces: readonly ElementFace[]
      readonly total: Vec3
      readonly point: Vec3
      readonly moment?: Vec3
    }

/**
 * Two bodies bonded across a gap or between meshes that do not match (a CalculiX *TIE). The
 * adapter picks the slave side and derives the position tolerance from the gap (ties.ts).
 */
export interface Tie {
  /** Each body's element faces on the interface. */
  readonly sides: readonly [readonly ElementFace[], readonly ElementFace[]]
  /** The measured gap between them (a press fit's overlap depth), mm, ≥ 0. */
  readonly gap: number
}

/** What became of one tie: the slave nodes CalculiX left unconnected. */
export interface TieMiss {
  /** Which of the tie's `sides` was the slave. */
  readonly slave: 0 | 1
  /** Unconnected slave nodes (0-based). */
  readonly nodes: readonly number[]
  /** Their share of the slave area, 0 to 1. */
  readonly share: number
}

/**
 * Mesh nodes a connector holds rigid together at one end (a rigid spider, connectors/spider.ts):
 * the nodes of the faces picked, 0-based. No node may also be held by a support, a tie's slave
 * side or another spider (dependents.ts refuses the request).
 */
export interface ConnectorEnd {
  readonly nodes: readonly number[]
}

/** Stiffness of a spring connector; 0 means none in that direction. N/mm and N·mm/rad. */
export interface SpringStiffness {
  readonly axial: number
  readonly shear: number
  readonly bending: number
  readonly torsion: number
}

/**
 * A connector between faces (assemblies specs 07 and 08). Every end is a rigid spider whose
 * reference sits at `centre` (a bolt's at its head and nut points).
 */
export type Connector =
  /**
   * Springs between two spiders, both referenced at `centre`, so a shear spring makes no couple.
   * `axes[0]` is the axial direction, `axes[1]` and `axes[2]` the two shear directions (unit,
   * orthogonal).
   */
  | {
      readonly kind: "spring"
      readonly from: ConnectorEnd
      readonly to: ConnectorEnd
      readonly centre: Vec3
      readonly axes: readonly [Vec3, Vec3, Vec3]
      readonly stiffness: SpringStiffness
    }
  /** One spider over every group: the groups move as one rigid piece. */
  | {
      readonly kind: "rigid"
      readonly groups: readonly [ConnectorEnd, ...ConnectorEnd[]]
      readonly centre: Vec3
    }
  /**
   * A bolt without preload: a B32 shank of circular section from the head spider's reference
   * `headAt` to the nut spider's `nutAt`, knotted at both ends (spec 08 section 6).
   */
  | {
      readonly kind: "bolt"
      readonly head: ConnectorEnd
      readonly nut: ConnectorEnd
      readonly headAt: Vec3
      readonly nutAt: Vec3
      /** Shank diameter, mm. */
      readonly diameter: number
      readonly material: { readonly E: number; readonly nu: number }
    }

/** What a connector passed to the bodies, from the forces ccx printed at its spiders' nodes. */
export interface ConnectorForces {
  /**
   * Per end, in the connector's order (spring: from, to; rigid: each group; bolt: head, nut):
   * the force the connector applies to the body there, N, and its moment about `centre`, N·mm.
   */
  readonly ends: readonly { readonly force: Vec3; readonly moment: Vec3 }[]
  readonly centre: Vec3
  /**
   * Springs and bolts: how far the second spider (a spring's `to`, a bolt's nut) moved and turned
   * from the first (global axes, mm and rad), from the reference and rotation nodes ccx printed.
   * Null for a rigid link.
   */
  readonly relative: {
    readonly u: Vec3
    readonly theta: Vec3
    /** The largest printed translation and rotation of its plain nodes: how fine `u` and `theta` are. */
    readonly sizes: { readonly u: number; readonly theta: number }
  } | null
}

/**
 * CalculiX linear equation solvers (contracts `LINEAR_SOLVERS`, one list for every package).
 * PaStiX is linked only in the ccx built by scripts/build-ccx-pastix.sh; `ccxSolvers` finds out
 * which ones a binary has. PARDISO needs Intel MKL and is not offered.
 */
export type LinearSolver = LinearSolverName

export interface SolveRequest {
  readonly mesh: SolverMesh
  readonly materials: SolverMaterials
  readonly supports: readonly Support[]
  readonly loads: readonly Load[]
  /** Bodies bonded where their meshes do not share nodes. */
  readonly ties: readonly Tie[]
  /** Springs, rigid links and bolts between faces. */
  readonly connectors: readonly Connector[]
  readonly workDir: string
  /** OpenMP threads for ccx; default 8, at most the process's core budget (`solverCores`). */
  readonly threads?: number
  /** Default 30 minutes. */
  readonly timeoutMs?: number
  /** Default: chosen from the problem size and the solvers the ccx binary has (`chooseSolver`). */
  readonly solver?: LinearSolver
}

/** Wall time per stage, ms. */
export interface StageTimings {
  /** Validation, constraint and load compilation, rigid-body check. */
  readonly prepareMs: number
  /** Formatting and writing the .inp deck. */
  readonly deckWriteMs: number
  /** The ccx process. */
  readonly ccxMs: number
  /** Reading and parsing the result files. */
  readonly readMs: number
  /** Von Mises, principal stresses, reactions. */
  readonly postMs: number
}

export interface SolveResult {
  /** 3 per node: ux uy uz, mm */
  readonly displacement: Float64Array
  /** 6 per node, extrapolated and averaged by ccx: xx yy zz xy yz zx, MPa */
  readonly stress: Float64Array
  /** 1 per node, MPa */
  readonly vonMises: Float64Array
  /** 3 per node: σ1 ≥ σ2 ≥ σ3, MPa */
  readonly principal: Float64Array
  /** 1 per element: the largest von Mises stress over its integration points, MPa */
  readonly elementPeakVonMises: Float64Array
  /** 24 per element: the stress at each of its 4 integration points (ccx order), xx yy zz xy yz zx, MPa */
  readonly integrationStress: Float64Array
  /** Reaction force of each support (same order as `supports`), N. A node shared by two supports counts for the first. */
  readonly reactions: readonly Vec3[]
  /** Sum of all applied loads, N. Equilibrium: Σ reactions + appliedTotal ≈ 0. */
  readonly appliedTotal: Vec3
  /** Reaction force at each supported node (node index → force), N. Sums to `reactions`. */
  readonly nodalReactions: ReadonlyMap<number, Vec3>
  /** Every applied load as consistent nodal forces (node index → force), N. Sums to `appliedTotal`. */
  readonly nodalLoads: ReadonlyMap<number, Vec3>
  /**
   * Warnings CalculiX printed in a run that otherwise succeeded, one line each. Warnings that
   * mean the model changed (a skipped card) fail the solve instead. Show these to the user.
   */
  readonly warnings: readonly string[]
  /**
   * Per request tie, in order, the slave nodes it left unconnected. Required, so a result with
   * ties cannot be read without saying whether they held (the summary's `ties` check).
   */
  readonly tieMisses: readonly TieMiss[]
  /** Per request connector, in order, what it passed to the bodies. */
  readonly connectors: readonly ConnectorForces[]
  readonly logTail: string
  /** Whole call, ms. */
  readonly wallTimeMs: number
  readonly timings: StageTimings
  /** The solver that produced the result. */
  readonly solver: LinearSolver
  /** The solver that failed first when the result came from SPOOLES after it; else null. */
  readonly fallback: { readonly from: LinearSolver; readonly reason: string } | null
}

export type SolverErrorCode =
  | "ToolMissing"
  | "BadRequest"
  | "RigidBodyMotion"
  | "SolverFailed"
  | "SolverTimeout"
  | "OutOfMemory"
  | "ResultsUnreadable"

export interface SolverError {
  readonly _tag: "SolverError"
  readonly code: SolverErrorCode
  readonly message: string
  readonly fix: string
  /** Solver log tail or other diagnostics. */
  readonly details?: string
  /**
   * The linear solver broke (a crash, an error it printed, no convergence, unreadable results), not
   * the model: another linear solver may well solve it (`solveLinearStatic` retries with SPOOLES).
   */
  readonly linearSolverFault?: true
}

/** `error`, marked as the linear solver's fault rather than the model's. */
export const linearSolverFault = (error: SolverError): SolverError => ({
  ...error,
  linearSolverFault: true,
})

export const solverError = (
  code: SolverErrorCode,
  message: string,
  fix: string,
  details?: string,
): SolverError =>
  details === undefined
    ? { _tag: "SolverError", code, message, fix }
    : { _tag: "SolverError", code, message, fix, details }
