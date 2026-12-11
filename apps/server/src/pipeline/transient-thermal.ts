import { join } from "node:path"
import {
  type AnalysisOf,
  type LoadpathError,
  type TransientThermalSummary,
  formatNumber,
  formatPercent,
} from "@loadpath/contracts"
import { ccxVersion } from "@loadpath/solver-calculix"
import {
  VERDICT_PASS,
  badgeOf,
  durationWords,
  itemsOf,
  thermalStudyOf,
  transientVerdictOf,
} from "@loadpath/study"
import { Result } from "effect"
import { UNITS } from "./eigen.ts"
import {
  type Check,
  type HeatPass,
  HEAT_ASSUMPTIONS,
  boundaryRows,
  heatPass,
  heatSolutionOf,
  locate,
} from "./heat-core.ts"
import { meshPlan } from "./request.ts"
import { type Analysis, type AnalysisInput, fromAdapter, run, runOf } from "./run.ts"
import { meshCheck, solverCheck } from "./summary.ts"

/*
 * The transient thermal pipeline (docs/specs/study-types/08): mesh → heat over time from the start
 * temperature → the same with every increment halved (the time-step check) → the steady state it
 * heads for (when heat can leave) → verdict on the whole history. The energy stored in the part
 * must equal the energy in less the energy out over the run (the adapter sums each increment's
 * heat times its length, as the implicit step does); a failed balance refuses the run.
 */

/** Energy stored = energy in − out within 1 % passes, 3 % warns (spec 08 §7). */
const ENERGY_PASS = 1
const ENERGY_WARN = 3
/** The peak with halved increments moves ≤ 1 % of the rise passes, ≤ 3 % warns. */
const STEP_PASS = 1
const STEP_WARN = 3
/** The share of its rise the hottest point has at the time constant. */
const TIME_CONSTANT_SHARE = 1 - Math.exp(-1)

interface History {
  readonly rows: TransientThermalSummary["history"]
  /** The frame where the hottest point is hottest over the run. */
  readonly peakFrame: number
}

const historyOf = (pass: HeatPass): History => {
  const rows = pass.result.frames.map((f) => {
    let [max, min] = [-Infinity, Infinity]
    for (const t of f.temperature) {
      if (t > max) max = t
      if (t < min) min = t
    }
    return { time: f.time, max, min }
  })
  // The latest instant at the hottest value: a face held at a temperature is that hot from the
  // start, and its field is the one worth showing at the end of the run.
  let peakFrame = 0
  rows.forEach((r, i) => {
    if (r.max >= (rows[peakFrame]?.max ?? -Infinity)) peakFrame = i
  })
  return { rows, peakFrame }
}

/** When the history's hottest point first passes `limit`, interpolated between instants; null if never. */
const firstPast = (
  rows: readonly { readonly time: number; readonly max: number }[],
  limit: number,
  initial: number,
): number | null => {
  let before = { time: 0, max: initial }
  for (const r of rows) {
    if (r.max > limit)
      return r.max === before.max
        ? r.time
        : before.time + ((limit - before.max) * (r.time - before.time)) / (r.max - before.max)
    before = r
  }
  return null
}

/**
 * When the hottest point first gets 63% of the way from the start to `target` (its rise, or its
 * fall when the part cools); null when it does not move.
 */
const timeConstantOf = (rows: History["rows"], initial: number, target: number): number | null => {
  const rise = target - initial
  if (Math.abs(rise) < 1e-6) return null
  const progress = rows.map((r) => ({ time: r.time, max: (r.max - initial) / rise }))
  return firstPast(progress, TIME_CONSTANT_SHARE, 0)
}

const energyCheck = (energy: TransientThermalSummary["energy"]): Check => {
  const amounts = `${formatNumber(energy.stored)} J stored, ${formatNumber(energy.in)} J in, ${formatNumber(energy.out)} J out`
  const status =
    energy.residualPct <= ENERGY_PASS ? "pass" : energy.residualPct <= ENERGY_WARN ? "warn" : "fail"
  return {
    id: "heatBalance",
    status,
    message:
      status === "pass"
        ? `The heat stored equals the heat in less the heat out within ${formatPercent(energy.residualPct)} (${amounts}; limit 1%).`
        : `The heat stored and the heat in less the heat out differ by ${formatPercent(energy.residualPct)} (${amounts}; limit 1%)${status === "fail" ? ": the temperatures are not trusted" : ""}.`,
    value: energy.residualPct,
  }
}

/**
 * The time-step check's numbers: the hottest point's history on the run and with every increment
 * halved, compared at the run's own instants (each is also one of the halved run's), the largest
 * difference as a share of how far the hottest point moved from the start. A part that cools is
 * judged on its fall as one that heats is on its rise.
 */
const timeStepOf = (
  rows: History["rows"],
  halvedRows: History["rows"],
  initial: number,
): NonNullable<TransientThermalSummary["timeStep"]> => {
  const span = Math.max(0, ...rows.map((r) => Math.abs(r.max - initial)))
  let worst = 0
  for (const r of rows) {
    const h = halvedRows.find((x) => Math.abs(x.time - r.time) <= 1e-9 * Math.max(1, r.time))
    if (h !== undefined) worst = Math.max(worst, Math.abs(h.max - r.max))
  }
  return {
    halved: Math.max(...halvedRows.map((r) => r.max)),
    changePct: span > 0 ? (100 * worst) / span : 0,
  }
}

const timeStepCheck = (step: NonNullable<TransientThermalSummary["timeStep"]>): Check => {
  const what = `With every time step halved the hottest point's history moves by at most ${formatPercent(step.changePct)} of its change from the start`
  const status =
    step.changePct <= STEP_PASS ? "pass" : step.changePct <= STEP_WARN ? "warn" : "fail"
  return {
    id: "timeStep",
    status,
    message:
      status === "pass"
        ? `${what} (limit 1%).`
        : `${what} (limit 1%)${status === "fail" ? ": the result depends on the time step, so it is not trusted" : ""}.`,
    value: step.changePct,
  }
}

export const runTransientThermal = async (
  input: AnalysisInput,
  analysis: AnalysisOf<"transientThermal">,
): Promise<Result.Result<Analysis, LoadpathError>> => {
  const ccx = await run(ccxVersion, input)
  if (Result.isFailure(ccx)) return Result.fail(fromAdapter(ccx.failure))
  const plan = meshPlan(input.ready)
  const duration = analysis.duration.value
  const initial = analysis.initialTemperature.value
  const dir = join(input.workDir, "pass1")
  const first = await heatPass(
    input,
    plan,
    dir,
    { meshing: 0, solving: 0 },
    { initial, transient: { duration, refine: 1 } },
  )
  if (Result.isFailure(first)) return Result.fail(first.failure)
  const pass = first.success
  input.onProgress("checking-singularities", 0)
  // The time-step check: the same mesh, every increment halved.
  const halved = await heatPass(
    input,
    plan,
    dir,
    { meshing: 0, solving: 0.3 },
    { initial, transient: { duration, refine: 2 } },
    pass.meshed,
  )
  // Where it heads: the steady state, when something lets heat leave (a cheap extra solve).
  const leaves = itemsOf(input.ready.study, "thermal").some((i) => {
    if (i.suppressed) return false
    const entry = thermalStudyOf(i.command)
    return entry.fixesTemperature || entry.removesHeat(i.command)
  })
  const steady = leaves
    ? await heatPass(
        input,
        plan,
        join(input.workDir, "steady"),
        { meshing: 0, solving: 0.6 },
        { initial, transient: null },
        pass.meshed,
      )
    : null
  input.onProgress("post", 0)

  const history = historyOf(pass)
  const mesh = pass.meshed.mesh
  const size = plan.globalSize
  const peakFrame = pass.result.frames[history.peakFrame]
  const lastFrame = pass.result.frames.at(-1)
  if (peakFrame === undefined || lastFrame === undefined) return Result.fail(fromAdapter(noFrames))
  const hottest = locate(input, mesh, peakFrame.temperature, true, size)
  // The coldest point over the run, at the instant it was coldest.
  let coldestFrame = 0
  history.rows.forEach((r, i) => {
    if (r.min < (history.rows[coldestFrame]?.min ?? Infinity)) coldestFrame = i
  })
  const coldest = locate(
    input,
    mesh,
    pass.result.frames[coldestFrame]?.temperature ?? lastFrame.temperature,
    false,
    size,
  )
  const energyIn = (pass.result.energy?.boundaries ?? []).reduce((s, e) => s + Math.max(0, e), 0)
  const energyOut = (pass.result.energy?.boundaries ?? []).reduce((s, e) => s + Math.max(0, -e), 0)
  const stored = pass.result.energy?.stored ?? NaN
  const scale = Math.max(Math.abs(stored), energyIn, energyOut)
  const energy = {
    stored: stored / 1000,
    in: energyIn / 1000,
    out: energyOut / 1000,
    residualPct: scale > 0 ? (100 * Math.abs(stored - (energyIn - energyOut))) / scale : 0,
  }
  const peak = hottest.value
  const timeStep = Result.isSuccess(halved)
    ? timeStepOf(history.rows, historyOf(halved.success).rows, initial)
    : null
  const steadyFrame =
    steady !== null && Result.isSuccess(steady) ? steady.success.result.frames.at(-1) : undefined
  const settledMax = steadyFrame === undefined ? null : Math.max(...steadyFrame.temperature)
  const settled =
    settledMax === null
      ? null
      : {
          max: settledMax,
          fraction:
            Math.abs(settledMax - initial) < 1e-9
              ? 1
              : Math.min(1, Math.max(0, (peak - initial) / (settledMax - initial))),
        }
  const limit = analysis.criteria.maxTemperature
  const exceeds = limit === null ? null : firstPast(history.rows, limit.value, initial)
  const exceedFrame =
    exceeds === null ? undefined : pass.result.frames.find((f) => f.time >= exceeds - 1e-9)
  const firstExceeds =
    exceeds === null || exceedFrame === undefined
      ? null
      : (() => {
          const at = locate(input, mesh, exceedFrame.temperature, true, size)
          return { time: exceeds, at: at.at, region: at.region }
        })()
  const target = settledMax ?? history.rows.at(-1)?.max ?? initial
  const timeConstant = timeConstantOf(history.rows, initial, target)
  const checks: Check[] = [
    meshCheck(pass.meshed.quality),
    solverCheck(pass.result.warnings),
    energyCheck(energy),
    timeStep === null
      ? {
          id: "timeStep",
          status: "warn",
          message: `The run with halved time steps could not be solved, so the time step is not checked: ${Result.isFailure(halved) ? halved.failure.message : ""}`,
        }
      : timeStepCheck(timeStep),
  ]
  const badge = badgeOf(checks)
  const refused = checks.find(
    (c) => c.status === "fail" && (c.id === "heatBalance" || c.id === "mesh"),
  )
  const runInfo = runOf(input, ccx.success, pass.meshed, pass.result.solver, size)
  const meshInfo = {
    nodes: pass.meshed.quality.nodes,
    elements: pass.meshed.quality.elements,
    size,
  }
  const verdict = transientVerdictOf({
    criteria: analysis.criteria,
    peak: { value: peak, time: peakFrame.time },
    duration,
    firstExceeds: exceeds,
  })
  const notes = [
    ...(settled === null
      ? ["Nothing lets heat leave, so the part keeps heating for as long as heat goes in."]
      : limit !== null && verdict.outcome === "holds" && settled.max > limit.value
        ? [
            `It would pass ${limit.text} if run longer: it settles at ${formatNumber(settled.max)} °C.`,
          ]
        : [
            `After ${durationWords(duration)} the hottest point is ${formatNumber(100 * settled.fraction, 3)}% of the way to where it settles, ${formatNumber(settled.max)} °C.`,
          ]),
    ...(timeConstant === null
      ? []
      : [`The hottest point gets 63% of its rise in ${durationWords(timeConstant)}.`]),
    ...HEAT_ASSUMPTIONS,
    "Convection and radiation hold their values through the run; heat loads follow their time profiles.",
  ]
  const summary: TransientThermalSummary = {
    analysis: "transientThermal",
    status: refused === undefined ? (badge === "green" ? "ok" : "warning") : "refused",
    verdict:
      refused === undefined
        ? {
            ...verdict,
            detail: `Hottest at ${hottest.region}, ${peakFrame.time >= duration * (1 - 1e-9) ? "at the end of the run" : `after ${durationWords(peakFrame.time)}`}.`,
            notes,
          }
        : {
            outcome: "refused",
            headline:
              refused.id === "heatBalance"
                ? "No temperatures: the heat stored does not match the heat in and out, so the result is not trusted."
                : "No temperatures: the mesh failed its quality check.",
            detail: refused.message,
            pass: VERDICT_PASS.refused,
            notes: [],
          },
    quality: { badge: refused === undefined ? badge : "red", checks },
    mesh: meshInfo,
    run: runInfo,
    units: UNITS,
    duration,
    temperature: {
      max: { value: peak, at: hottest.at, region: hottest.region },
      min: { value: coldest.value, at: coldest.at, region: coldest.region },
      unit: "°C",
      time: peakFrame.time,
    },
    history: history.rows,
    firstExceeds,
    settled,
    timeConstant,
    boundaries: boundaryRows(pass.boundaries, pass.result.heat.at(-1) ?? []),
    energy,
    timeStep,
  }
  return Result.succeed({
    ready: input.ready,
    summary,
    solution: null,
    heat: refused === undefined ? heatSolutionOf(mesh, peakFrame, false) : null,
  })
}

const noFrames = {
  _tag: "SolverError" as const,
  code: "ResultsUnreadable" as const,
  message: "CalculiX finished the heat run but wrote no temperatures.",
  fix: "Run the study again; if it repeats, report it with the deck in the work directory.",
}
