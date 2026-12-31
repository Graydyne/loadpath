import {
  type AnalysisOf,
  type FatigueSummary,
  type LoadpathError,
  type StaticSummary,
  formatGrowth,
  formatNumber,
  scaledMotion,
  staticSummaryOf,
} from "@loadpath/contracts"
import { readyMaterials } from "@loadpath/session-core"
import {
  concluded,
  gluedNotes,
  loadIntoSupportNotes,
  curveUse,
  curveTest,
  damageField,
  dutyOf,
  evaluateFatigue,
  fatigueMaterialOf,
  fatigueNotes,
  fatigueVerdictOf,
  marinFactors,
  marinProduct,
  marinWords,
  refusedVerdict,
  responseNotes,
  signedEquivalent,
} from "@loadpath/study"
import { Result } from "effect"
import { surfaceNodes } from "./extremes.ts"
import { regionAt } from "./regions.ts"
import { type Analysis, type AnalysisInput, runStatic } from "./run.ts"
import { elementSizeAround } from "./singularity.ts"

/*
 * The fatigue pipeline (docs/specs/study-types/09-fatigue.md): the static pipeline in full (mesh,
 * solve, singularity re-solve, checks), then life from its trusted stress. Every number is read
 * at trusted surface nodes, outside the regions the static run excluded as singular, so a
 * singular hot spot can never set the life; the static checks carry over, with the convergence
 * check judged again for life, which moves with stress to a high power.
 */

type Check = FatigueSummary["quality"]["checks"][number]

const UNITS = { length: "mm", force: "N", stress: "MPa" } as const

/** The static numbers a fatigue summary keeps: everything but the static verdict and checks. */
const staticPart = (s: StaticSummary): FatigueSummary["static"] => ({
  peaks: s.peaks,
  reactions: s.reactions,
  appliedTotal: s.appliedTotal,
  singularities: s.singularities,
  limits: s.limits,
  ...(s.connectors === undefined ? {} : { connectors: s.connectors }),
  ...(s.bodies === undefined ? {} : { bodies: s.bodies }),
  ...(s.interfaces === undefined ? {} : { interfaces: s.interfaces }),
  ...(s.increments === undefined ? {} : { increments: s.increments }),
})

const NO_FACTORS = { surface: 1, size: 1, load: 1, reliability: 1, temperature: 1 }

/** A fatigue summary with no life: the static run refused, or the material cannot be judged. */
const refused = (
  s: StaticSummary,
  headline: string,
  detail: string,
  checks: readonly Check[],
  analysis: AnalysisOf<"fatigue">,
  notes: readonly string[] = [],
): FatigueSummary => ({
  analysis: "fatigue",
  status: "refused",
  verdict: refusedVerdict(headline, detail, [...notes]),
  quality: { badge: "red", checks: [...checks] },
  mesh: s.mesh,
  run: s.run,
  units: UNITS,
  measure: analysis.measure,
  life: { cycles: null, beyond: null, infinite: false },
  required: null,
  safetyFactor: null,
  target: analysis.criteria.targetSafetyFactor ?? 1,
  damage: null,
  governing: { value: 0, at: [0, 0, 0], region: "", amplitude: 0, mean: 0, equivalent: 0 },
  blocks: [],
  factors: NO_FACTORS,
  curve: { material: "", source: "", conditions: "", meanStress: "" },
  static: staticPart(s),
})

/** Within this change of the peak stress between meshes, life is settled (09 §7). */
const LIFE_SETTLED_PCT = 1

/**
 * The static convergence check judged for life: a stress that moved a few percent between the
 * two meshes moves life by that to the curve's power, so only 1 % passes; a fail stays a fail.
 * The check was made at the static peak: when life governs elsewhere, it says so.
 */
const lifeConvergence = (c: Check, governsAtPeak: boolean, place: string): Check => {
  if (c.status === "fail") return c
  if (!governsAtPeak)
    return {
      ...c,
      status: "warn",
      message: `${c.message} Life governs at ${place}, not at the stress peak the check compared, so its mesh was not checked there.`,
    }
  const growth = c.value
  if (growth === undefined || Math.abs(growth) <= LIFE_SETTLED_PCT) return c
  return {
    ...c,
    status: "warn",
    message: `${c.message} For fatigue that is not settled: life moves with the stress to a high power, so a ${formatGrowth(growth)} change in stress can change life by a factor of ${formatNumber((1 + Math.abs(growth) / 100) ** 8, 2)} or more. Refine there for a reliable life.`,
  }
}

const NOTCH_CHECK: Check = {
  id: "notch",
  status: "pass",
  message:
    "No notch sensitivity was applied: the computed peak stress is used in full, which is cautious at sharp notches.",
}

export const runFatigue = async (
  input: AnalysisInput,
  analysis: AnalysisOf<"fatigue">,
): Promise<Result.Result<Analysis, LoadpathError>> => {
  // The static pass judges nothing itself: the fatigue verdict replaces its verdict.
  const statics = await runStatic(input, {
    type: "static",
    criteria: { targetSafetyFactor: null, maxDisplacement: null },
  })
  if (Result.isFailure(statics)) return statics
  const s = staticSummaryOf(statics.success.summary)
  const solution = statics.success.solution
  if (s === null) return statics
  const ready = input.ready
  const done = (summary: FatigueSummary, withSolution = solution) =>
    Result.succeed({ ready, summary, solution: withSolution })
  const staticChecks = s.quality.checks
  const loaded = s.verdict.motion
  if (s.status === "refused" || solution === null || loaded === null)
    return done(
      refused(s, s.verdict.headline, s.verdict.detail, staticChecks, analysis, s.verdict.notes),
      null,
    )

  const [material] = readyMaterials(ready)
  const found = fatigueMaterialOf(material)
  if (Result.isFailure(found))
    return done(
      refused(
        s,
        "No fatigue life: the material has no usable fatigue data.",
        found.failure.message,
        staticChecks,
        analysis,
        [found.failure.fix],
      ),
    )
  const m = found.success
  const marinInput = {
    surface: analysis.surface,
    reliability: analysis.reliability,
    loading: analysis.loading,
    size: analysis.size?.value ?? null,
    ultimate: m.ultimate,
    test: curveTest(m.data.curve),
  }
  const factors = marinFactors(marinInput)
  const curve = curveUse(m.data, {
    ultimate: m.ultimate,
    yield: m.yield,
    meanStress: analysis.meanStress,
    marin: marinProduct(factors),
  })
  if (Result.isFailure(curve))
    return done(
      refused(
        s,
        "No fatigue life: the material's curve cannot be used with these settings.",
        curve.failure.message,
        staticChecks,
        analysis,
        [curve.failure.fix],
      ),
    )
  const use = curve.success

  const { mesh, globalSize, result } = solution.solved
  const peak = signedEquivalent(analysis.measure, result.vonMises, result.principal)
  const surface = Array.from(surfaceNodes(mesh))
  const judged = surface.filter((n) => solution.trusted[n] === 1)
  const duty = dutyOf(analysis)
  const evaluation = evaluateFatigue(use, peak, judged, duty)
  if (evaluation === null)
    return done(
      refused(
        s,
        "No fatigue life: every hot spot is a singularity, so there is no trusted stress to read it from.",
        s.verdict.detail,
        staticChecks,
        analysis,
      ),
    )
  const e = evaluation
  const at: [number, number, number] = [
    mesh.nodes[3 * e.node] ?? 0,
    mesh.nodes[3 * e.node + 1] ?? 0,
    mesh.nodes[3 * e.node + 2] ?? 0,
  ]
  const size = elementSizeAround(mesh, e.node, globalSize)
  const place = regionAt(ready.geometry, mesh, at, size).name
  const staticAt = s.peaks.governing?.at ?? null
  const governsAtPeak =
    staticAt === null || Math.hypot(...at.map((v, i) => v - (staticAt[i] ?? 0))) <= 2 * size
  const checks: Check[] = [
    ...staticChecks.map((c) =>
      c.id === "convergence" ? lifeConvergence(c, governsAtPeak, place) : c,
    ),
    NOTCH_CHECK,
  ]
  const target = analysis.criteria.targetSafetyFactor ?? 1
  const maxScale = duty.blocks.reduce((x, b) => Math.max(x, b.scale), 0)
  const staticFactor = s.peaks.safetyFactor.min
  // The part moves furthest in the largest block, and every block is the one solve scaled.
  const motion = scaledMotion(loaded, maxScale)
  const verdict = fatigueVerdictOf({
    life: e.life,
    required: e.required,
    blocks: analysis.blocks.length,
    damage: e.damage,
    safetyFactor: e.safetyFactor,
    target,
    targetSet: analysis.criteria.targetSafetyFactor !== null,
    requiredBeyondData: e.requiredBeyondData,
    place,
    firstCycleFactor: staticFactor === null || maxScale === 0 ? null : staticFactor / maxScale,
    motion,
  })
  const said = responseNotes({
    study: ready.study,
    minSf: null,
    displacement: (s.peaks.displacement.value ?? 0) * maxScale,
    motion,
  })
  const notes = [
    ...said.notes,
    ...loadIntoSupportNotes(ready.study, ready.geometry),
    ...gluedNotes(ready.study, ready.geometry),
    ...verdict.notes,
    ...fatigueNotes({
      material: m,
      curve: use,
      measure: analysis.measure,
      marin: marinWords(marinInput, factors),
      blocks: analysis.blocks.length,
      life: e.life,
    }),
  ]
  const fix = said.fix ?? verdict.fix
  const life = e.life
  const {
    verdict: final,
    quality,
    badge,
  } = concluded(
    {
      outcome: verdict.outcome,
      headline: verdict.headline,
      detail: `Governs at ${place}: ${STRESS_WORD[analysis.measure]} ${formatNumber(e.peak)} MPa at the study's loads.`,
      pass: verdict.pass,
      motion,
      missed: verdict.missed,
      notes,
      ...(fix === undefined ? {} : { fix }),
    },
    checks,
  )
  const summary: FatigueSummary = {
    analysis: "fatigue",
    status: badge === "green" ? "ok" : "warning",
    verdict: final,
    quality,
    mesh: s.mesh,
    run: s.run,
    units: UNITS,
    measure: analysis.measure,
    life: {
      cycles: life.kind === "life" ? life.cycles : null,
      beyond: life.kind === "beyond" ? life.cycles : null,
      infinite: life.kind === "endless",
    },
    required: e.required,
    safetyFactor: e.safetyFactor,
    target,
    damage: e.damage,
    governing: {
      value: e.peak,
      at,
      region: place,
      amplitude: e.cycle.amplitude,
      mean: e.cycle.mean,
      equivalent: e.cycle.equivalent,
    },
    blocks: analysis.blocks.length < 2 ? [] : e.blocks.map(blockRow),
    factors,
    curve: {
      material: m.name,
      source: m.source,
      conditions: m.data.conditions,
      meanStress: use.meanStressWords,
    },
    static: staticPart(s),
  }
  return Result.succeed({
    ready,
    summary,
    solution: {
      ...solution,
      // Every surface node, trusted or not: the plot hatches the excluded ones as stress plots do.
      fatigue: duty.required === null ? null : { damage: damageField(use, peak, surface, duty) },
    },
  })
}

const STRESS_WORD = {
  signedVonMises: "signed von Mises",
  maxPrincipal: "principal stress",
} as const

const blockRow = (b: {
  readonly scale: number
  readonly ratio: number
  readonly cycles: number
  readonly reading: { readonly kind: string; readonly cycles?: number }
  readonly damage: number
}): FatigueSummary["blocks"][number] => ({
  scale: b.scale,
  ratio: b.ratio,
  cycles: b.cycles,
  life: b.reading.kind === "endless" ? null : (b.reading.cycles ?? null),
  damage: Number.isFinite(b.damage) ? b.damage : 0,
})
