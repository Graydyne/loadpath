import {
  type AnalysisOf,
  type BucklingSummary,
  type LoadpathError,
  type RunInfo,
  formatNumber,
  smallMotion,
} from "@loadpath/contracts"
import { solve, solveLinearStatic } from "@loadpath/solver-calculix"
import {
  NOT_HELD_HEADLINE,
  concluded,
  gluedNotes,
  loadIntoSupportNotes,
  bucklingVerdictOf,
  itemLabel,
  itemsOf,
  refusedVerdict,
  responseNotes,
  safetyFactorOf,
} from "@loadpath/study"
import { Result } from "effect"
import { type Check, UNITS, prepare, shapeWords, shapesAtRoot } from "./eigen.ts"
import { weakestMaterial } from "./body-materials.ts"
import { displacementMagnitude } from "./fields.ts"
import { regionAt } from "./regions.ts"
import { type Analysis, type AnalysisInput, fromAdapter, run, runOf } from "./run.ts"
import { equilibriumCheck, meshCheck, solverCheck } from "./summary.ts"

/*
 * The buckling pipeline (docs/specs/study-types/03): mesh → static solve of the study's loads
 * (the reference load: its equilibrium and its stress for the yield comparison) → *BUCKLE on the
 * same mesh → factors split into positive (the load buckles the part) and negative (only the
 * reversed load would) → checks → verdict. Every load is scaled; no knockdown is applied.
 */

const NO_PLACE = { value: 0, at: [0, 0, 0] as const, region: "" }

const refused = (
  headline: string,
  detail: string,
  checks: readonly Check[],
  runInfo: RunInfo,
  mesh: BucklingSummary["mesh"],
): BucklingSummary => ({
  analysis: "buckling",
  status: "refused",
  verdict: refusedVerdict(headline, detail, []),
  quality: { badge: "red", checks: [...checks] },
  mesh,
  run: runInfo,
  units: UNITS,
  factors: [],
  reversed: [],
  criticalLoads: [],
  preload: { vonMises: { ...NO_PLACE, at: [0, 0, 0] }, safetyFactor: null },
})

const LEADING_NUMBER = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*(.*)$/i

/** A load's own value text scaled by `factor`, in its own unit: "500 N" × 1.49 → "745 N". */
const scaledText = (text: string, factor: number): string => {
  const match = LEADING_NUMBER.exec(text)
  if (match === null) return `${formatNumber(factor)}× ${text}`
  const [, number = "", unit = ""] = match
  return `${formatNumber(Number(number) * factor)}${unit === "" ? "" : ` ${unit}`}`
}

export const runBuckling = async (
  input: AnalysisInput,
  analysis: AnalysisOf<"buckling">,
): Promise<Result.Result<Analysis, LoadpathError>> => {
  const prepared = await prepare(input)
  if (Result.isFailure(prepared)) return Result.fail(prepared.failure)
  const { meshed, mapped, ccx, mesh, plan } = prepared.success
  const done = (summary: BucklingSummary): Result.Result<Analysis, LoadpathError> =>
    Result.succeed({ ready: input.ready, summary, solution: null })
  const meshQuality = meshCheck(meshed.quality)

  input.onProgress("solving", 0)
  const reference = await run(solveLinearStatic(mapped.request), input)
  if (Result.isFailure(reference)) {
    const error = reference.failure
    if (error.code !== "RigidBodyMotion") return Result.fail(fromAdapter(error))
    return done(
      refused(
        NOT_HELD_HEADLINE,
        error.message,
        [
          meshQuality,
          { id: "rigidBody", status: "fail", message: `${error.message} ${error.fix}` },
        ],
        runOf(input, ccx, meshed, null, plan.globalSize),
        mesh,
      ),
    )
  }
  const statics = reference.success
  const equilibrium = equilibriumCheck(statics, meshed.mesh.nodes)

  input.onProgress("solving", 0.5)
  const buckled = await run(solve("buckle", { ...mapped.request, modes: analysis.modes }), input)
  if (Result.isFailure(buckled)) return Result.fail(fromAdapter(buckled.failure))
  input.onProgress("post", 0)
  const result = buckled.success
  const runInfo = runOf(input, ccx, meshed, result.solver, plan.globalSize)
  const solver = solverCheck([...statics.warnings, ...result.warnings])
  const checks = [meshQuality, solver, equilibrium]
  const fatal = checks.find((c) => c.status === "fail")
  if (fatal !== undefined)
    return done(
      refused(
        "No buckling factor: the solution failed its quality checks.",
        fatal.message,
        checks,
        runInfo,
        mesh,
      ),
    )

  const positive = result.factors
    .filter((f) => f.factor > 0)
    .toSorted((a, b) => a.factor - b.factor)
  const reversed = result.factors
    .filter((f) => f.factor < 0)
    .toSorted((a, b) => b.factor - a.factor)
    .map((f, i) => ({ n: i + 1, factor: f.factor }))
  const [lowest] = positive
  if (lowest === undefined)
    return done({
      ...refused(
        "No buckling factor: every mode found needs the load reversed.",
        `The ${result.factors.length} factors CalculiX found are all negative: the loads pull the part straight rather than compress it.`,
        checks,
        runInfo,
        mesh,
      ),
      reversed,
    })

  const shapes = shapesAtRoot(
    positive.map((f) => f.factor),
    positive.map((f) => f.shape),
  )
  const factors = positive.map((f, i) => {
    const words = shapeWords(input.ready, meshed.mesh, shapes[i] ?? [f.shape], plan.globalSize)
    return { n: i + 1, factor: f.factor, peak: words.peak, motion: words.motion }
  })
  const criticalLoads = itemsOf(input.ready.study, "load")
    .filter((item) => !item.suppressed)
    .map((item) => ({
      itemId: item.id,
      name: itemLabel(item),
      value: scaledText(item.command.value.text, lowest.factor),
    }))

  // The reference load's peak von Mises over the nodes (not singularity-checked: a conservative
  // yield comparison) and the safety factor it gives.
  let peakNode = 0
  for (let n = 1; n < statics.vonMises.length; n++)
    if ((statics.vonMises[n] ?? 0) > (statics.vonMises[peakNode] ?? 0)) peakNode = n
  const peakAt = [
    meshed.mesh.nodes[3 * peakNode] ?? 0,
    meshed.mesh.nodes[3 * peakNode + 1] ?? 0,
    meshed.mesh.nodes[3 * peakNode + 2] ?? 0,
  ] as const
  const peakStress = statics.vonMises[peakNode] ?? 0
  // The weakest material over the peak anywhere: conservative for an assembly.
  const strength = weakestMaterial(input.ready).properties.yield
  const yieldFactor =
    strength === null || !(peakStress > 0) ? null : safetyFactorOf(strength, peakStress)

  const moved = displacementMagnitude(statics.displacement).reduce((m, v) => Math.max(m, v), 0)
  const motion = smallMotion(moved, input.ready.geometry.diagonal)
  const verdict = bucklingVerdictOf({
    criteria: analysis.criteria,
    factor: lowest.factor,
    yieldFactor,
    criticalLoads,
    motion,
  })
  const said = responseNotes({
    study: input.ready.study,
    minSf: null,
    displacement: moved,
    motion,
  })
  const fix = said.fix ?? verdict.fix
  const {
    verdict: final,
    quality,
    badge,
  } = concluded(
    {
      outcome: verdict.outcome,
      headline: verdict.headline,
      detail: `Mode 1: ${factors[0]?.motion ?? ""}.`,
      pass: verdict.pass,
      motion,
      missed: verdict.missed,
      notes: [
        ...said.notes,
        ...loadIntoSupportNotes(input.ready.study, input.ready.geometry),
        ...gluedNotes(input.ready.study, input.ready.geometry),
        ...verdict.notes,
      ],
      ...(fix === undefined ? {} : { fix }),
    },
    checks,
  )
  return done({
    analysis: "buckling",
    status: badge === "green" ? "ok" : "warning",
    verdict: final,
    quality,
    mesh,
    run: runInfo,
    units: UNITS,
    factors,
    reversed,
    criticalLoads,
    preload: {
      vonMises: {
        value: peakStress,
        at: [...peakAt],
        region: regionAt(input.ready.geometry, meshed.mesh, [...peakAt], plan.globalSize).name,
      },
      safetyFactor: yieldFactor,
    },
  })
}
