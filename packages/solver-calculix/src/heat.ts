import { type ToolServices, Tools } from "@loadpath/tools"
import { Effect, Result } from "effect"
import { num } from "./cards.ts"
import { ccxSolvers } from "./capabilities.ts"
import { compileConstraints } from "./constraints.ts"
import { writeStepDeck } from "./deck.ts"
import { SOLVER_KEYWORD } from "./static-step.ts"
import { type EigenSolver } from "./eigen-step.ts"
import { boundaryHeat, storedHeat } from "./heat-flows.ts"
import { materialTable, missingCards } from "./materials.ts"
import { nodeAt } from "./faces.ts"
import { scale } from "./math.ts"
import { type HeatFrame, parseHeatDat, parseHeatFrd } from "./readers/heat.ts"
import { solveJob } from "./runner.ts"
import { chooseSolver, fallbackSolver, fallbackWarning } from "./solve.ts"
import {
  type HeatBoundary,
  type TimeProfile,
  compileHeat,
  profileOf,
  temperatureSetName,
  writeHeatBoundaries,
  writeHeatModel,
} from "./thermal-loads.ts"
import {
  type LinearSolver,
  type MaterialCards,
  type SolverError,
  type SolverMaterials,
  type SolverMesh,
  type Vec3,
  solverError,
} from "./types.ts"

/*
 * CalculiX's heat transfer step on the static model's mesh (docs/specs/study-types/05 and 08):
 * C3D10 elements carry temperature as degree of freedom 11, so one mesh serves heat and stress
 * node for node. A steady step is `*HEAT TRANSFER, STEADY STATE`; a transient one runs fixed
 * increments that Loadpath chooses (`transientSchedule`), every one written, so the energy over
 * the run can be summed increment by increment and the time-step check can halve them.
 */

/** A heat solve: steady when `transient` is null. */
export interface HeatRequest {
  readonly mesh: SolverMesh
  /** Each needs a conductivity; a transient solve also a density and specific heat. */
  readonly materials: SolverMaterials
  readonly boundaries: readonly HeatBoundary[]
  /** °C: the part's temperature at the start (transient), or the first guess (steady). */
  readonly initial: number
  readonly transient: {
    /** s */
    readonly duration: number
    /** 1 for the run, 2 to halve every increment (the time-step check). */
    readonly refine: 1 | 2
  } | null
  readonly workDir: string
  readonly threads?: number
  readonly timeoutMs?: number
}

export interface HeatResult {
  /** Every written increment, oldest first; a steady solve has one. */
  readonly frames: readonly HeatFrame[]
  /** Per frame, the heat through each boundary (request order), mW, positive into the part. */
  readonly heat: readonly (readonly number[])[]
  /**
   * A transient run's energy, mJ: stored in the part at the end, and through each boundary over
   * the run (each increment's heat times its length, as the implicit step integrates it). Null
   * for a steady solve.
   */
  readonly energy: { readonly stored: number; readonly boundaries: readonly number[] } | null
  readonly warnings: readonly string[]
  readonly logTail: string
  readonly wallTimeMs: number
  readonly solver: EigenSolver
}

/** Halve the time this many times below the duration: the first knot is duration / 4096. */
const HALVINGS = 12
/** Increments between two knots of the schedule, at least (times `refine`). */
const PER_INTERVAL = 4
/**
 * No increment longer than the duration over this: the implicit step is first-order in time, so
 * late in a run, where the knots are far apart, a cap keeps its error to a fraction of a percent
 * for any time constant the run can show.
 */
const MAX_INCREMENT_SHARE = 40

/**
 * The transient's increments as steps of equal increments: knots at the duration halved 12
 * times (heating is fastest at the start), plus every time a profile changes slope, so a load
 * switched off at 300 s is off from an increment boundary. Each interval [a, b] is one `*STEP`
 * of equal increments: at least `PER_INTERVAL`, none longer than the duration / 40, times
 * `refine`.
 */
export const transientSchedule = (
  duration: number,
  profiles: readonly TimeProfile[],
  refine: 1 | 2,
): readonly { readonly from: number; readonly to: number; readonly increments: number }[] => {
  const knots = new Set<number>([0, duration])
  for (let k = 1; k <= HALVINGS; k++) knots.add(duration / 2 ** k)
  for (const p of profiles) for (const [t] of p) if (t > 0 && t < duration) knots.add(t)
  const sorted = [...knots].toSorted((a, b) => a - b)
  // Two knots closer than a millionth of the duration are one: a zero-length step fails in ccx.
  const merged = sorted.filter((t, i) => i === 0 || t - (sorted[i - 1] ?? 0) > duration * 1e-6)
  return merged.slice(1).map((to, i) => {
    const from = merged[i] ?? 0
    const capped = Math.ceil((to - from) / (duration / MAX_INCREMENT_SHARE) - 1e-9)
    return { from, to, increments: Math.max(PER_INTERVAL, capped) * refine }
  })
}

/** Temperatures and heat flux to the .frd file, and the heat at each held node set to the .dat. */
const writeOutputs = (out: string[], owned: readonly (readonly number[])[]): void => {
  out.push("*NODE FILE", "NT", "*EL FILE", "HFL")
  owned.forEach((nodes, k) => {
    if (nodes.length > 0) out.push(`*NODE PRINT, NSET=${temperatureSetName(k)}, TOTALS=ONLY`, "RFL")
  })
}

/** The step blocks of a heat solve. */
const writeHeatSteps = (
  out: string[],
  input: {
    readonly boundaries: readonly HeatBoundary[]
    readonly compiled: ReturnType<typeof compileHeat>
    readonly transient: HeatRequest["transient"]
    readonly solver: EigenSolver
  },
): void => {
  const { boundaries, compiled, transient } = input
  const solver = `SOLVER=${SOLVER_KEYWORD[input.solver]}`
  if (transient === null) {
    out.push("*STEP", `*HEAT TRANSFER, STEADY STATE, ${solver}`, "1., 1.")
    writeHeatBoundaries(out, { boundaries, compiled, transient: false })
    writeOutputs(out, compiled.owned)
    out.push("*END STEP")
    return
  }
  const profiles = boundaries.flatMap((b) => {
    const p = profileOf(b)
    return p === undefined ? [] : [p]
  })
  transientSchedule(transient.duration, profiles, transient.refine).forEach((step, i) => {
    const dt = (step.to - step.from) / step.increments
    out.push(`*STEP, INC=${step.increments + 10}`)
    // DIRECT: fixed increments of dt, so every written increment is one the energy sum knows.
    out.push(`*HEAT TRANSFER, DIRECT, ${solver}`, `${num(dt)}, ${num(step.to - step.from)}`)
    if (i === 0) writeHeatBoundaries(out, { boundaries, compiled, transient: true })
    writeOutputs(out, compiled.owned)
    out.push("*END STEP")
  })
}

const centroid = (mesh: SolverMesh, e: number): Vec3 => {
  let c: Vec3 = [0, 0, 0]
  for (let k = 0; k < 4; k++) {
    const x = nodeAt(mesh, mesh.elements[10 * e + k] ?? 0)
    c = [c[0] + x[0], c[1] + x[1], c[2] + x[2]]
  }
  return scale(c, 1 / 4)
}

const badRequest = (message: string, fix: string): SolverError =>
  solverError("BadRequest", message, fix)

/** Why the request cannot be solved as given; undefined when it can. */
const heatProblem = (req: HeatRequest, cards: MaterialCards): SolverError | undefined => {
  const nodeCount = req.mesh.nodes.length / 3
  const elementCount = req.mesh.elements.length / 10
  if (!Number.isInteger(nodeCount) || !Number.isInteger(elementCount) || elementCount === 0)
    return badRequest("The mesh arrays have the wrong length.", "Re-mesh the part.")
  const missing = missingCards(req.materials, cards)
  if (missing.length > 0)
    return badRequest(
      `The material has no ${missing.join(" or ")}, which a ${req.transient === null ? "steady" : "transient"} heat solve needs.`,
      "Give the material the missing thermal property.",
    )
  if (req.transient !== null && !materialTable(req.materials).every((m) => m.density > 0))
    return badRequest(
      "The material has no density, so the part stores no heat.",
      "Give the material a density.",
    )
  for (const [i, b] of req.boundaries.entries()) {
    const nodes = b.kind === "temperature" ? b.nodes : []
    if (nodes.some((n) => !Number.isInteger(n) || n < 0 || n >= nodeCount))
      return badRequest(`Heat boundary ${i} names a node outside the mesh.`, "Re-mesh the part.")
    if ("faces" in b && b.faces.some(([e, f]) => e < 0 || e >= elementCount || f < 1 || f > 4))
      return badRequest(`Heat boundary ${i} names a face outside the mesh.`, "Re-mesh the part.")
  }
  if (req.transient !== null && !(req.transient.duration > 0))
    return badRequest("A transient heat solve needs a duration above 0 s.", "Give a duration.")
  return undefined
}

/** The direct solver a heat step factors with: as an eigenvalue step chooses (never iterative). */
const heatSolver = (
  nodeCount: number,
  available: ReadonlySet<LinearSolver>,
): EigenSolver | null => {
  const chosen = chooseSolver(nodeCount, available)
  if (chosen !== "iterative-scaling") return chosen
  return available.has("spooles") ? "spooles" : available.has("pastix") ? "pastix" : null
}

/**
 * Temperatures and heat flux of a C3D10 mesh under its heat boundaries: steady, or over time
 * from `initial`. Every frame's heat per boundary comes with it (heat-flows.ts).
 */
export const solveHeat = (req: HeatRequest): Effect.Effect<HeatResult, SolverError, ToolServices> =>
  Effect.gen(function* () {
    const started = performance.now()
    const cards: MaterialCards = {
      conductivity: true,
      specificHeat: req.transient !== null,
      expansionZero: null,
    }
    const invalid = heatProblem(req, cards)
    if (invalid !== undefined) return yield* Effect.fail(invalid)
    const { ccx } = yield* Tools
    const available = ccx === null ? new Set<LinearSolver>() : yield* ccxSolvers(ccx)
    const nodeCount = req.mesh.nodes.length / 3
    const solver = ccx === null ? "spooles" : heatSolver(nodeCount, available)
    if (solver === null)
      return yield* Effect.fail(
        solverError(
          "ToolMissing",
          `This CalculiX (${ccx ?? "ccx"}) has neither PaStiX nor SPOOLES, which a heat step needs.`,
          "Run scripts/setup-tools.sh, or set LOADPATH_CCX to a full CalculiX build.",
        ),
      )
    const compiled = compileHeat(req.mesh, req.boundaries)
    const transient = req.transient !== null
    const model = {
      mesh: req.mesh,
      materials: req.materials,
      constraints: compileConstraints([]),
      reactionSets: [],
      parts: [],
      materialCards: cards,
      preStep: (out: string[]) =>
        writeHeatModel(out, {
          mesh: req.mesh,
          boundaries: req.boundaries,
          compiled,
          initial: req.initial,
          transient,
        }),
    }
    const attempt = (chosen: EigenSolver) =>
      Effect.map(
        solveJob(
          {
            deck: writeStepDeck(
              model,
              transient ? "Loadpath transient heat" : "Loadpath heat",
              (out) =>
                writeHeatSteps(out, {
                  boundaries: req.boundaries,
                  compiled,
                  transient: req.transient,
                  solver: chosen,
                }),
            ),
            workDir: req.workDir,
            ...(req.threads === undefined ? {} : { threads: req.threads }),
            ...(req.timeoutMs === undefined ? {} : { timeoutMs: req.timeoutMs }),
            locateElement: (e) => centroid(req.mesh, e),
          },
          ({ frd, dat }) => {
            const frames = parseHeatFrd(frd, nodeCount)
            if (typeof frames === "string") return frames
            const prints = parseHeatDat(dat)
            if (typeof prints === "string") return prints
            // The .frd and .dat files print times to different digits: the nearest print within
            // a ten-thousandth of the time is the same instant (increments are at least 2% apart).
            const printedAt = (time: number) =>
              prints.find((p) => Math.abs(p.time - time) <= 1e-4 * Math.abs(time))?.heat ??
              new Map<string, number>()
            const needsPrint = compiled.owned.some((nodes) => nodes.length > 0)
            const heat: number[][] = []
            for (const frame of frames) {
              const printed = printedAt(frame.time)
              if (needsPrint && printed.size === 0)
                return `the .dat file has no heat printed at time ${frame.time}`
              heat.push(
                boundaryHeat(
                  req.mesh,
                  req.boundaries,
                  compiled,
                  frame.temperature,
                  printed,
                  transient ? frame.time : null,
                ),
              )
            }
            return { frames, heat }
          },
        ),
        (out) => ({ ...out, solver: chosen }),
      )
    const first = yield* Effect.result(attempt(solver))
    const retry = (failure: SolverError) => {
      const retryWith = fallbackSolver(solver, failure, available)
      if (retryWith === null || retryWith === "iterative-scaling") return Effect.fail(failure)
      return Effect.map(attempt(retryWith), (second) => ({
        ...second,
        warnings: [
          fallbackWarning({ from: solver, reason: failure.message }, retryWith),
          ...second.warnings,
        ],
      }))
    }
    const run = Result.isSuccess(first) ? first.success : yield* retry(first.failure)
    const { frames, heat } = run.result
    let energy: HeatResult["energy"] = null
    if (transient) {
      const last = frames.at(-1)
      const boundaries = req.boundaries.map(() => 0)
      let previous = 0
      frames.forEach((frame, n) => {
        const dt = frame.time - previous
        previous = frame.time
        heat[n]?.forEach((q, b) => (boundaries[b] = (boundaries[b] ?? 0) + q * dt))
      })
      // ccx's printed heat at a held node leaves out the heat that node's row stores, as it leaves
      // out the film (heat-flows.ts): over the run that is the held nodes' share of the heat
      // stored, ∫ ρ c (Σ Nᵢ) (T_end − T₀) dV, which the boundary holding them supplied.
      const heldBy = new Map<number, Set<number>>()
      for (const [node, { boundary }] of compiled.held) {
        const set = heldBy.get(boundary) ?? new Set<number>()
        set.add(node)
        heldBy.set(boundary, set)
      }
      if (last !== undefined)
        for (const [b, nodes] of heldBy)
          boundaries[b] =
            (boundaries[b] ?? 0) +
            storedHeat(req.mesh, req.materials, last.temperature, req.initial, nodes)
      energy = {
        stored:
          last === undefined
            ? NaN
            : storedHeat(req.mesh, req.materials, last.temperature, req.initial),
        boundaries,
      }
    }
    return {
      frames,
      heat,
      energy,
      warnings: run.warnings,
      logTail: run.logTail,
      wallTimeMs: performance.now() - started,
      solver: run.solver,
    }
  })
