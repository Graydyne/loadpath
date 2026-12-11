import { join } from "node:path"
import {
  type AnalysisOf,
  type HeatResults,
  type LoadpathError,
  type ThermalSummary,
  formatPercent,
} from "@loadpath/contracts"
import { ccxVersion } from "@loadpath/solver-calculix"
import { VERDICT_PASS, badgeOf, thermalVerdictOf } from "@loadpath/study"
import { Result } from "effect"
import { UNITS } from "./eigen.ts"
import {
  type Check,
  type HeatPass,
  type HeatSolution,
  HEAT_ASSUMPTIONS,
  balanceOf,
  boundaryRows,
  budgetSentence,
  coldestBoundary,
  compareSolves,
  heatBalanceCheck,
  heatConvergenceCheck,
  heatPass,
  heatSolutionOf,
  locate,
  refinedAround,
} from "./heat-core.ts"
import { meshPlan } from "./request.ts"
import { type Analysis, type AnalysisInput, fromAdapter, run, runOf } from "./run.ts"
import { meshCheck, solverCheck } from "./summary.ts"

/*
 * The steady thermal pipeline (docs/specs/study-types/05): mesh → heat step → heat balance →
 * the same on a mesh refined around the hottest point → convergence → verdict. A failed balance
 * refuses the run: temperatures are never shown without their quality block saying they hold.
 */

/** A steady heat solve judged: its numbers, its checks and what it publishes. */
export interface JudgedHeat {
  readonly results: HeatResults
  readonly checks: readonly Check[]
  readonly pass: HeatPass
  readonly solution: HeatSolution
  /** The hottest point's node and place, on the final mesh. */
  readonly peak: ReturnType<typeof locate>
  readonly refusal: { readonly headline: string; readonly detail: string } | null
}

/** The coldest boundary temperature: the base the peak's rise is measured from. */
const coldest = (p: HeatPass) =>
  coldestBoundary(p.boundaries) ?? Math.min(...(p.result.frames[0]?.temperature ?? [0]))

/** A steady pass's one frame. */
const frameOf = (p: HeatPass) => p.result.frames.at(-1)

/** Solve steady heat on the study's mesh and on one refined around the hottest point; judge both. */
export const judgedSteadyHeat = async (
  input: AnalysisInput,
  progress: { readonly meshing: number; readonly solving: number; readonly checking: number },
): Promise<Result.Result<JudgedHeat, LoadpathError>> => {
  const plan = meshPlan(input.ready)
  // The first guess: the coldest boundary temperature, so radiation starts from a sensible state.
  const firstPass = await heatPass(input, plan, join(input.workDir, "pass1"), progress, {
    initial: 20,
    transient: null,
  })
  if (Result.isFailure(firstPass)) return Result.fail(firstPass.failure)
  const first = firstPass.success
  const firstFrame = frameOf(first)
  if (firstFrame === undefined) return Result.fail(fromAdapter(noFrame))
  const firstRows = boundaryRows(first.boundaries, first.result.heat.at(-1) ?? [])
  const firstPeak = locate(input, first.meshed.mesh, firstFrame.temperature, true, plan.globalSize)

  input.onProgress("checking-singularities", progress.checking)
  const refinedPlan = refinedAround(plan, first.meshed.mesh, firstPeak.node)
  const second = await heatPass(
    input,
    refinedPlan,
    join(input.workDir, "pass2"),
    { meshing: progress.checking, solving: progress.checking + 0.05 },
    { initial: coldest(first), transient: null },
  )
  // The refined solve is a check: when it cannot be made, the first solve stands, unchecked.
  const final = Result.isSuccess(second) ? second.success : first
  const frame = frameOf(final) ?? firstFrame
  const rows = boundaryRows(final.boundaries, final.result.heat.at(-1) ?? [])
  const mesh = final.meshed.mesh
  const peak = locate(input, mesh, frame.temperature, true, final.plan.globalSize)
  const coldestPoint = locate(input, mesh, frame.temperature, false, final.plan.globalSize)
  const solution = heatSolutionOf(mesh, frame, true)
  const fluxPeak = locate(input, mesh, solution.heatFlux, true, final.plan.globalSize)
  const balance = balanceOf(rows)
  const convergence = Result.isSuccess(second)
    ? compareSolves(
        { peak: firstPeak.value, rows: firstRows },
        {
          peak: peak.value,
          rows,
          at: [peak.at[0], peak.at[1], peak.at[2]],
          localSize: refinedPlan.refinements.at(-1)?.size ?? final.plan.globalSize,
        },
        coldest(final),
      )
    : null
  const checks: Check[] = [
    meshCheck(final.meshed.quality),
    solverCheck(final.result.warnings),
    heatBalanceCheck(balance),
    convergence === null
      ? {
          id: "convergence",
          status: "warn",
          message: `The mesh refined around the hottest point could not be solved, so the temperatures are not checked against a finer mesh: ${Result.isFailure(second) ? second.failure.message : ""}`,
        }
      : heatConvergenceCheck(convergence),
  ]
  const results: HeatResults = {
    temperature: {
      max: { value: peak.value, at: peak.at, region: peak.region },
      min: { value: coldestPoint.value, at: coldestPoint.at, region: coldestPoint.region },
      unit: "°C",
    },
    heatFlux: {
      max: { value: fluxPeak.value, at: fluxPeak.at, region: fluxPeak.region },
      unit: "W/m^2",
    },
    boundaries: rows,
    balance,
    convergence:
      convergence === null
        ? null
        : {
            first: convergence.first,
            refined: convergence.refined,
            risePct: convergence.risePct,
            heatPct: convergence.heatPct,
          },
  }
  const failed = checks.find(
    (c) => c.status === "fail" && (c.id === "heatBalance" || c.id === "mesh"),
  )
  return Result.succeed({
    results,
    checks,
    pass: final,
    solution,
    peak,
    refusal:
      failed === undefined
        ? null
        : {
            headline:
              failed.id === "heatBalance"
                ? `No temperatures: heat in and out differ by ${formatPercent(balance.residualPct)}, so the result is not trusted.`
                : "No temperatures: the mesh failed its quality check.",
            detail: failed.message,
          },
  })
}

const noFrame = {
  _tag: "SolverError" as const,
  code: "ResultsUnreadable" as const,
  message: "CalculiX finished the heat step but wrote no temperatures.",
  fix: "Run the study again; if it repeats, report it with the deck in the work directory.",
}

export const runThermal = async (
  input: AnalysisInput,
  analysis: AnalysisOf<"thermal">,
): Promise<Result.Result<Analysis, LoadpathError>> => {
  const ccx = await run(ccxVersion, input)
  if (Result.isFailure(ccx)) return Result.fail(fromAdapter(ccx.failure))
  const judged = await judgedSteadyHeat(input, { meshing: 0, solving: 0, checking: 0 })
  if (Result.isFailure(judged)) return Result.fail(judged.failure)
  input.onProgress("post", 0)
  const { results, checks, pass, solution, refusal } = judged.success
  const runInfo = runOf(input, ccx.success, pass.meshed, pass.result.solver, pass.plan.globalSize)
  const mesh = {
    nodes: pass.meshed.quality.nodes,
    elements: pass.meshed.quality.elements,
    size: pass.plan.globalSize,
  }
  const badge = badgeOf(checks)
  const summary: ThermalSummary =
    refusal === null
      ? (() => {
          const verdict = thermalVerdictOf({
            criteria: analysis.criteria,
            peak: results.temperature.max.value,
          })
          return {
            analysis: "thermal",
            status: badge === "green" ? "ok" : "warning",
            verdict: {
              ...verdict,
              detail: `Hottest at ${results.temperature.max.region}. ${budgetSentence(results.boundaries)}`,
              notes: [...HEAT_ASSUMPTIONS],
            },
            quality: { badge, checks },
            mesh,
            run: runInfo,
            units: UNITS,
            ...results,
          }
        })()
      : {
          analysis: "thermal",
          status: "refused",
          verdict: {
            outcome: "refused",
            headline: refusal.headline,
            detail: refusal.detail,
            pass: VERDICT_PASS.refused,
            notes: [],
          },
          quality: { badge: "red", checks },
          mesh,
          run: runInfo,
          units: UNITS,
          ...results,
        }
  return Result.succeed({
    ready: input.ready,
    summary,
    solution: null,
    heat: refusal === null ? solution : null,
  })
}
