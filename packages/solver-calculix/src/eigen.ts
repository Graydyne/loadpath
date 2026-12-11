import { type ToolServices, Tools } from "@loadpath/tools"
import { Effect, Result } from "effect"
import { ccxSolvers } from "./capabilities.ts"
import { type FreeMotion, compileConstraints, freeRigidMotions } from "./constraints.ts"
import { type DeckModel, writeStepDeck } from "./deck.ts"
import { type EigenSolver, writeBuckleBlock, writeFrequencyBlock } from "./eigen-step.ts"
import { nodeAt } from "./faces.ts"
import { compileLoads } from "./loads.ts"
import { scale } from "./math.ts"
import { loadParts } from "./parts/loads.ts"
import { supportParts } from "./parts/supports.ts"
import {
  frequencyOf,
  parseBuckleDat,
  parseFrdModes,
  parseFrequencyDat,
  sameValue,
  unitShape,
} from "./readers/eigen.ts"
import { type JobReader, solveJob } from "./runner.ts"
import { chooseSolver, fallbackSolver, fallbackWarning, notHeldError, validate } from "./solve.ts"
import {
  type LinearSolver,
  type SolveRequest,
  type SolverError,
  type SolverMesh,
  type Vec3,
  solverError,
} from "./types.ts"
import { densityOf, materialTable } from "./materials.ts"

/*
 * CalculiX's eigenvalue steps on the static model: natural frequencies (`*FREQUENCY`) and linear
 * buckling factors (`*BUCKLE`). Each writes the shared model (deck.ts) with its own step block
 * (eigen-step.ts), runs ccx and reads the modes (readers/eigen.ts). Mode shapes come back scaled
 * so the largest nodal displacement is 1: an eigenvector has no size of its own.
 */

/** A mode shape: 3 per node, normalised so the largest displacement is 1. */
export interface ModeShape {
  /** 1 = the first mode ccx printed. */
  readonly n: number
  readonly shape: Float64Array
}

/** A linear perturbation step cannot hold a one-sided contact: eigen requests carry none. */
type ContactFields = "contacts" | "penaltyScale" | "onIncrement"

/** Eigenmodes of the held (or free) part: `*FREQUENCY`. */
export interface FrequencyRequest extends Omit<
  SolveRequest,
  "loads" | "solver" | "ties" | "connectors" | ContactFields
> {
  /** How many modes beyond the rigid motions the supports leave free, 1..50. */
  readonly modes: number
  /** Search only this band, Hz; null from 0 Hz up. */
  readonly range: { readonly from: number; readonly to: number } | null
}

export interface FrequencyMode extends ModeShape {
  /** Hz; 0 for a rigid motion (an eigenvalue at or below zero). */
  readonly frequency: number
  /** Effective modal mass along x, y, z, tonne (manual §6.9.2). */
  readonly effectiveMass: Vec3
}

export interface FrequencyResult {
  /** Every mode ccx found, lowest first, rigid motions included. */
  readonly modes: readonly FrequencyMode[]
  /** The rigid motions the supports leave free: their count was asked for on top of `modes`. */
  readonly free: readonly FreeMotion[]
  /** The mass the effective masses are fractions of, along x, y, z, tonne. */
  readonly totalMass: Vec3
  /** ccx said the highest mode found is below the range's top: there may be more modes in it. */
  readonly rangeShort: boolean
  /** ccx's other warnings, one line each. */
  readonly warnings: readonly string[]
  readonly logTail: string
  readonly wallTimeMs: number
  readonly solver: EigenSolver
}

/** Linear buckling of the request's loads as the reference load: `*BUCKLE`. */
export interface BuckleRequest extends Omit<
  SolveRequest,
  "solver" | "ties" | "connectors" | ContactFields
> {
  /** How many factors to find. */
  readonly modes: number
}

export interface BuckleResult {
  /** Each factor with its mode, in the order ccx printed them (negative ones included). */
  readonly factors: readonly (ModeShape & { readonly factor: number })[]
  readonly warnings: readonly string[]
  readonly logTail: string
  readonly wallTimeMs: number
  readonly solver: EigenSolver
}

/** ccx's warning when the band asked for may hold more modes than were found (arpack.c). */
const RANGE_SHORT_RE = /not all frequencies in the requested interval/i

/**
 * The direct solver an eigenvalue step factors with, or null when this ccx has none that fits:
 * as a static solve would choose, never the iterative one (ccx refuses it there), and only
 * SPOOLES when the part is free to move. ccx
 * factors K − σM with σ = 1 (arpack.c); for a free part that matrix is nearly singular, and
 * PaStiX's single-precision factor then returns spurious modes (measured on a free 100 x 10 x 10
 * bar: an eigenvalue of −5.2e4 and a 761 Hz mode that SPOOLES, in double precision, does not
 * find; held parts agree to every printed digit).
 */
const eigenSolver = (
  nodeCount: number,
  available: ReadonlySet<LinearSolver>,
  free: boolean,
): EigenSolver | null => {
  if (free) return available.has("spooles") ? "spooles" : null
  const chosen = chooseSolver(nodeCount, available)
  if (chosen !== "iterative-scaling") return chosen
  return available.has("spooles") ? "spooles" : available.has("pastix") ? "pastix" : null
}

const noEigenSolver = (ccx: string, free: boolean): SolverError =>
  solverError(
    "ToolMissing",
    free
      ? `This CalculiX (${ccx}) has no SPOOLES solver, which the frequencies of a part free to move need.`
      : `This CalculiX (${ccx}) has neither PaStiX nor SPOOLES, which an eigenvalue step needs.`,
    "Run scripts/setup-tools.sh, or set LOADPATH_CCX to a full CalculiX build.",
  )

const centroid = (mesh: SolverMesh, e: number): Vec3 => {
  let c: Vec3 = [0, 0, 0]
  for (let k = 0; k < 4; k++) {
    const x = nodeAt(mesh, mesh.elements[10 * e + k] ?? 0)
    c = [c[0] + x[0], c[1] + x[1], c[2] + x[2]]
  }
  return scale(c, 1 / 4)
}

/**
 * Write the deck with `block` for the chosen solver, run it and read it; once more with SPOOLES
 * when the first solver itself failed (as the static solve does).
 */
const runEigen = <A>(
  req: Pick<SolveRequest, "mesh" | "workDir" | "threads" | "timeoutMs">,
  model: DeckModel,
  heading: string,
  block: (solver: EigenSolver) => (out: string[]) => void,
  read: JobReader<A>,
  free: boolean,
) =>
  Effect.gen(function* () {
    const { ccx } = yield* Tools
    const available = ccx === null ? new Set<LinearSolver>() : yield* ccxSolvers(ccx)
    // Without a ccx, solveJob itself fails with ToolMissing; the solver named does not matter.
    const solver =
      ccx === null ? "spooles" : eigenSolver(req.mesh.nodes.length / 3, available, free)
    if (solver === null) return yield* Effect.fail(noEigenSolver(ccx ?? "ccx", free))
    const attempt = (chosen: EigenSolver) =>
      Effect.map(
        solveJob(
          {
            deck: writeStepDeck(model, heading, block(chosen)),
            workDir: req.workDir,
            ...(req.threads === undefined ? {} : { threads: req.threads }),
            ...(req.timeoutMs === undefined ? {} : { timeoutMs: req.timeoutMs }),
            locateElement: (e) => centroid(req.mesh, e),
          },
          read,
        ),
        (out) => ({ ...out, solver: chosen }),
      )
    const first = yield* Effect.result(attempt(solver))
    if (Result.isSuccess(first)) return first.success
    const retryWith = fallbackSolver(solver, first.failure, available)
    if (retryWith === null || retryWith === "iterative-scaling")
      return yield* Effect.fail(first.failure)
    const second = yield* attempt(retryWith)
    return {
      ...second,
      warnings: [
        fallbackWarning({ from: solver, reason: first.failure.message }, retryWith),
        ...second.warnings,
      ],
    }
  })

/**
 * Natural frequencies and mode shapes of a C3D10 mesh. A part the supports leave free (in some
 * directions or all) is allowed: ccx shifts the eigenproblem (σ = 1 in arpack.c), so its
 * singular stiffness factors, and its rigid motions come out near 0 Hz. The step asks for one
 * extra mode per free motion, so `modes` elastic modes are still found.
 */
export const solveFrequency = (
  req: FrequencyRequest,
): Effect.Effect<FrequencyResult, SolverError, ToolServices> =>
  Effect.gen(function* () {
    const started = performance.now()
    const invalid = validate({ ...req, loads: [], ties: [], connectors: [], contacts: [] })
    if (invalid !== undefined) return yield* Effect.fail(invalid)
    if (!materialTable(req.materials).every((m) => m.density > 0))
      return yield* Effect.fail(
        solverError(
          "BadRequest",
          "The material has no density, so the part has no mass to vibrate.",
          "Give the material a density (steel: 7.85 g/cm³).",
        ),
      )
    const parts = supportParts(req.mesh, req.supports)
    const constraints = compileConstraints(parts)
    const free = freeRigidMotions(req.mesh, constraints)
    const nodeCount = req.mesh.nodes.length / 3
    const count = req.modes + free.length
    const run = yield* runEigen(
      req,
      { mesh: req.mesh, materials: req.materials, constraints, reactionSets: [], parts },
      "Loadpath frequency",
      (solver) => (out) => writeFrequencyBlock(out, { count, range: req.range, solver }),
      ({ frd, dat }) => {
        const tables = parseFrequencyDat(dat)
        if (typeof tables === "string") return tables
        const shapes = parseFrdModes(frd, nodeCount)
        if (typeof shapes === "string") return shapes
        // ccx leaves modes outside the range out of both files alike (arpack.c, writeev.f).
        if (shapes.length !== tables.modes.length)
          return `the .frd file has ${shapes.length} modes but the .dat file ${tables.modes.length}`
        const modes: FrequencyMode[] = []
        for (const [i, shape] of shapes.entries()) {
          const printed = tables.modes[i]
          if (printed === undefined) return `mode ${i + 1} is missing from the .dat file`
          const frequency = frequencyOf(printed.eigenvalue)
          if (printed.eigenvalue > 0 && !sameValue(shape.value, frequency))
            return `mode ${i + 1} is ${shape.value} Hz in the .frd file but ${frequency} Hz in the .dat file`
          modes.push({
            n: i + 1,
            shape: unitShape(shape.shape),
            frequency,
            effectiveMass: printed.effectiveMass,
          })
        }
        return { modes, totalMass: tables.totalMass }
      },
      free.length > 0,
    )
    return {
      ...run.result,
      free,
      rangeShort: run.warnings.some((w) => RANGE_SHORT_RE.test(w)),
      warnings: run.warnings.filter((w) => !RANGE_SHORT_RE.test(w)),
      logTail: run.logTail,
      wallTimeMs: performance.now() - started,
      solver: run.solver,
    }
  })

/**
 * Linear buckling factors and mode shapes of the request's loads on a held C3D10 mesh: the
 * factors λ for which λ times the loads makes the stiffness singular (manual §6.9.4, §7.5). Only
 * the stress stiffness of the reference load enters, so a factor is the elastic bifurcation of a
 * perfect part. Under-held models fail with `RigidBodyMotion` before ccx runs.
 */
export const solveBuckle = (
  req: BuckleRequest,
): Effect.Effect<BuckleResult, SolverError, ToolServices> =>
  Effect.gen(function* () {
    const started = performance.now()
    const invalid = validate({ ...req, ties: [], connectors: [], contacts: [] })
    if (invalid !== undefined) return yield* Effect.fail(invalid)
    const supports = supportParts(req.mesh, req.supports)
    const constraints = compileConstraints(supports)
    const free = freeRigidMotions(req.mesh, constraints)
    if (free.length > 0) return yield* Effect.fail(notHeldError(free, req.supports.length))
    const forLoads = loadParts(req.mesh, req.loads)
    if (Result.isFailure(forLoads)) return yield* Effect.fail(forLoads.failure)
    const parts = [...supports, ...forLoads.success]
    const loads = compileLoads(req.mesh, forLoads.success, densityOf(req.materials))
    const nodeCount = req.mesh.nodes.length / 3
    const run = yield* runEigen(
      req,
      { mesh: req.mesh, materials: req.materials, constraints, reactionSets: [], parts },
      "Loadpath buckling",
      (solver) => (out) => writeBuckleBlock(out, { count: req.modes, loads, parts, solver }),
      ({ frd, dat }) => {
        const factors = parseBuckleDat(dat)
        if (typeof factors === "string") return factors
        const blocks = parseFrdModes(frd, nodeCount)
        if (typeof blocks === "string") return blocks
        // The first block is the static state of the reference load; one block per mode follows.
        const modes = blocks.slice(1)
        if (modes.length !== factors.length)
          return `the .frd file has ${modes.length} buckling modes but the .dat file ${factors.length} factors`
        const out: (ModeShape & { factor: number })[] = []
        for (const [i, mode] of modes.entries()) {
          const factor = factors[i] ?? NaN
          if (!sameValue(mode.value, factor))
            return `buckling mode ${i + 1} has factor ${mode.value} in the .frd file but ${factor} in the .dat file`
          out.push({ n: i + 1, shape: unitShape(mode.shape), factor })
        }
        return out
      },
      false,
    )
    return {
      factors: run.result,
      warnings: run.warnings,
      logTail: run.logTail,
      wallTimeMs: performance.now() - started,
      solver: run.solver,
    }
  })
