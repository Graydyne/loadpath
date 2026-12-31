import {
  type AnalysisOf,
  type HeatResults,
  type LoadpathError,
  type StaticSummary,
  type ThermalStressSummary,
  formatNumber,
  staticSummaryOf,
} from "@loadpath/contracts"
import type { VolumeMesh } from "@loadpath/mesher-gmsh"
import { VERDICT_PASS, concluded, itemsOf, refusedVerdict, thermalVerdictOf } from "@loadpath/study"
import { Result } from "effect"
import {
  type Check,
  type HeatPass,
  type HeatSolution,
  HEAT_ASSUMPTIONS,
  balanceOf,
  boundaryRows,
  budgetSentence,
  heatBalanceCheck,
  heatPass,
  heatSolutionOf,
  locate,
} from "./heat-core.ts"
import { meshPlan, uniformTemperature } from "./request.ts"
import { type Analysis, type AnalysisInput, type TemperatureSource, runStatic } from "./run.ts"

/*
 * The thermal stress pipeline (docs/specs/study-types/07): the static pipeline, with every stress
 * solve loaded by temperatures solved on its own mesh, node for node — the singularity check's
 * refined mesh included, so exclusion and convergence apply to thermal stress as to any stress.
 * With no thermal loads, one uniform temperature load stands in and no heat is solved. The heat
 * balance of the final mesh's heat solve is judged first: no stress without trusted temperatures.
 */

/** The heat solve's own numbers on the final mesh, for the summary's `heat`. */
const heatNumbers = (
  input: AnalysisInput,
  pass: HeatPass,
): {
  readonly results: HeatResults
  readonly solution: HeatSolution
  readonly check: Check
} | null => {
  const frame = pass.result.frames.at(-1)
  if (frame === undefined) return null
  const mesh = pass.meshed.mesh
  const { temperature } = frame
  const solution = heatSolutionOf(mesh, frame, true)
  const rows = boundaryRows(pass.boundaries, pass.result.heat.at(-1) ?? [])
  const balance = balanceOf(rows)
  const size = pass.plan.globalSize
  const hot = locate(input, mesh, temperature, true, size)
  const cold = locate(input, mesh, temperature, false, size)
  const flux = locate(input, mesh, solution.heatFlux, true, size)
  return {
    results: {
      temperature: {
        max: { value: hot.value, at: hot.at, region: hot.region },
        min: { value: cold.value, at: cold.at, region: cold.region },
        unit: "°C",
      },
      heatFlux: { max: { value: flux.value, at: flux.at, region: flux.region }, unit: "W/m^2" },
      boundaries: rows,
      balance,
      // The refined mesh is the singularity check's, around the stress hot spots: the stress
      // convergence check covers it.
      convergence: null,
    },
    solution,
    check: heatBalanceCheck(balance),
  }
}

/** A temperature the whole part has: one value, no place of its own. */
const whole = (value: number) => ({
  value,
  at: [0, 0, 0] as const satisfies readonly [number, number, number],
  region: "the whole part",
})

/** The headline when the temperature limit fails too: "…, and the hottest point is …". */
const withTemperature = (
  verdict: StaticSummary["verdict"],
  heatVerdict: ReturnType<typeof thermalVerdictOf>,
): StaticSummary["verdict"] => {
  if (heatVerdict.outcome !== "fails") return verdict
  const reason = heatVerdict.headline.replace(/^Fails: /, "").replace(/\.$/, "")
  if (VERDICT_PASS[verdict.outcome] === false)
    return {
      ...verdict,
      missed: [...verdict.missed, ...heatVerdict.missed],
      headline: `${verdict.headline.replace(/\.$/, "")}, and ${reason}.`,
    }
  return {
    ...verdict,
    outcome: "fails",
    pass: VERDICT_PASS.fails,
    missed: heatVerdict.missed,
    headline: `Fails: ${reason}.`,
  }
}

export const runThermalStress = async (
  input: AnalysisInput,
  analysis: AnalysisOf<"thermalStress">,
): Promise<Result.Result<Analysis, LoadpathError>> => {
  const study = input.ready.study
  const reference = analysis.referenceTemperature.value
  const heated = itemsOf(study, "thermal").some((i) => !i.suppressed)
  const plan = meshPlan(input.ready)
  // Every heat solve by the mesh its temperatures went onto: the final one is the solution's.
  const passes = new Map<VolumeMesh, HeatPass>()
  const fromHeat: TemperatureSource = async (mesh, meshed, dir) => {
    const pass = await heatPass(
      input,
      plan,
      dir,
      { meshing: 0, solving: 0 },
      { initial: reference, transient: null },
      { ...meshed, mesh },
    )
    if (Result.isFailure(pass)) return Result.fail(pass.failure)
    passes.set(mesh, pass.success)
    const frame = pass.success.result.frames.at(-1)
    return Result.succeed({
      reference,
      nodal: frame?.temperature ?? new Float64Array(mesh.nodes.length / 3).fill(reference),
    })
  }
  const uniform = uniformTemperature(study, reference)
  const fromUniform: TemperatureSource = (mesh) =>
    Promise.resolve(
      Result.succeed(
        uniform ?? { reference, nodal: new Float64Array(mesh.nodes.length / 3).fill(reference) },
      ),
    )
  const solved = await runStatic(
    input,
    {
      type: "static",
      criteria: {
        targetSafetyFactor: analysis.criteria.targetSafetyFactor,
        maxDisplacement: analysis.criteria.maxDisplacement,
      },
    },
    heated ? fromHeat : fromUniform,
  )
  if (Result.isFailure(solved)) return Result.fail(solved.failure)
  const done = solved.success
  // runStatic answers with a static summary.
  const own = staticSummaryOf(done.summary)
  if (own === null) return Result.succeed(done)
  const finalMesh = done.solution?.solved.mesh
  const lastPass = finalMesh === undefined ? [...passes.values()].at(-1) : passes.get(finalMesh)
  const heat = heated && lastPass !== undefined ? heatNumbers(input, lastPass) : null
  const {
    analysis: _type,
    status,
    verdict,
    quality,
    mesh,
    run,
    units,
    compared: _compared,
    diff: _diff,
    design: _design,
    standards,
    meshStudy: _meshStudy,
    beforeMeshStudy: _beforeMeshStudy,
    ...results
  } = own
  const flat = uniform === null || "nodal" in uniform ? reference : uniform.uniform
  const temperature: ThermalStressSummary["temperature"] =
    heat !== null ? heat.results.temperature : { max: whole(flat), min: whole(flat), unit: "°C" }
  const checks = heat === null ? quality.checks : [heat.check, ...quality.checks]
  const balanceFailed = heat?.check.status === "fail"
  const heatVerdict = thermalVerdictOf({
    criteria: { maxTemperature: analysis.criteria.maxTemperature },
    peak: temperature.max.value,
  })
  const span =
    temperature.max.value === temperature.min.value
      ? `The whole part at ${formatNumber(temperature.max.value)} °C`
      : `Temperatures ${formatNumber(temperature.min.value)} to ${formatNumber(temperature.max.value)} °C`
  const final = concluded(
    balanceFailed
      ? refusedVerdict(
          "No stress: heat in and out of the heat solve do not balance, so its temperatures are not trusted.",
          heat?.check.message ?? "",
        )
      : status === "refused"
        ? verdict
        : (() => {
            const judged = withTemperature(verdict, heatVerdict)
            return {
              ...judged,
              detail: `${judged.detail} ${span}, stress-free at ${formatNumber(reference)} °C.${heat === null ? "" : ` ${budgetSentence(heat.results.boundaries)}`}`,
              notes: [
                ...judged.notes,
                ...(heat === null
                  ? [
                      "One uniform temperature: temperature differences across the part are not modelled (add thermal loads for those).",
                    ]
                  : HEAT_ASSUMPTIONS),
                "Expansion is linear, with one coefficient at every temperature.",
              ],
            }
          })(),
    checks,
  )
  const summary: ThermalStressSummary = {
    analysis: "thermalStress",
    status: balanceFailed
      ? "refused"
      : status === "refused"
        ? "refused"
        : final.badge === "green"
          ? status
          : "warning",
    verdict: final.verdict,
    quality: final.quality,
    mesh,
    run,
    units,
    ...(standards === undefined ? {} : { standards }),
    static: results,
    temperature,
    referenceTemperature: reference,
    heat: heat?.results ?? null,
  }
  return Result.succeed({
    ready: input.ready,
    summary,
    solution: balanceFailed ? null : done.solution,
    heat: balanceFailed ? null : (heat?.solution ?? null),
  })
}
