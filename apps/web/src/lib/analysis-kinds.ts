import {
  type AnalysisSettings,
  type AnalysisTable,
  type NonlinearResult,
  type StaticResults,
  type SummaryTable,
  type VerdictOutcome,
  formatFactor,
  formatGrowth,
  formatRefinement,
  singularName,
  formatNumber,
  matchAnalysis,
  tidyNumbers,
} from "@loadpath/contracts"
import {
  type CriterionState,
  type PlasticVerdictInput,
  VERDICT_PASS,
  strainText,
  verdictCriteria,
} from "@loadpath/study"
import { capitalise } from "./format"
import type { SingularSpot } from "./verdict"

/*
 * How the app shows each analysis type: the setup guide's targets line and the verdict card's
 * numbers. One entry per type, so a new type does not compile until it says how the app shows
 * it; nothing else in the app compares an analysis type.
 */

/** The Targets step's value: the criteria set, in a phrase; null when none is. */
const TARGETS: AnalysisTable<string | null> = {
  static: ({ criteria: c }) =>
    c.targetSafetyFactor === null
      ? null
      : `Safety factor ${formatNumber(c.targetSafetyFactor)}${c.maxDisplacement ? `, displacement ${c.maxDisplacement.text}` : ""}`,
  modal: ({ criteria: c }) =>
    c.minFrequency === null ? null : `First mode at least ${c.minFrequency.text}`,
  buckling: ({ criteria: c }) =>
    c.minLoadFactor === null ? null : `Load factor at least ${formatNumber(c.minLoadFactor)}`,
  thermal: ({ criteria: c }) =>
    c.maxTemperature === null ? null : `Temperature at most ${c.maxTemperature.text}`,
  thermalStress: ({ criteria: c }) =>
    c.targetSafetyFactor === null
      ? null
      : `Safety factor ${formatNumber(c.targetSafetyFactor)}${c.maxTemperature ? `, temperature ${c.maxTemperature.text}` : ""}`,
  transientThermal: ({ criteria: c }) =>
    c.maxTemperature === null ? null : `Temperature at most ${c.maxTemperature.text}`,
  fatigue: ({ criteria: c }) =>
    c.minLife === null ? null : `Life at least ${c.minLife.text} cycles`,
}

export const targetsLine = (analysis: AnalysisSettings): string | null =>
  matchAnalysis(analysis, TARGETS)

/** Which types take the nonlinear options (plasticity, large deformation): static only. */
const NONLINEAR: AnalysisTable<boolean> = {
  static: () => true,
  modal: () => false,
  buckling: () => false,
  thermal: () => false,
  thermalStress: () => false,
  transientThermal: () => false,
  fatigue: () => false,
}

/** Whether the study's type can be solved nonlinear (the Study panel's Nonlinear section). */
export const takesNonlinear = (analysis: AnalysisSettings): boolean =>
  matchAnalysis(analysis, NONLINEAR)

/** What the verdict reads of a plastic run, from its summary's nonlinear block; null without. */
const plasticOf = (n: NonlinearResult | null): PlasticVerdictInput | null => {
  const p = n?.plasticStrain ?? null
  if (p === null) return null
  return {
    peak: p.peak === null ? null : { value: p.peak.value, region: p.peak.region },
    limit: p.limit.value,
    permanentSet: n?.unloaded?.permanentSet.value ?? null,
  }
}

/**
 * A plastic run's own numbers: its peak plastic strain against the limit, and with unloading
 * the permanent set and the residual stress. "Plastic strain 0.4% (limit 5%)."
 */
const plasticFacts = (n: NonlinearResult | null): string[] => {
  const p = n?.plasticStrain ?? null
  const out: string[] = []
  if (p !== null)
    out.push(
      p.peak === null
        ? `No plastic strain (limit ${strainText(p.limit.value)}).`
        : `Plastic strain ${strainText(p.peak.value)} (limit ${strainText(p.limit.value)}).`,
    )
  const u = n?.unloaded ?? null
  if (u !== null) {
    out.push(`Permanent set ${formatNumber(u.permanentSet.value, 3)} mm.`)
    if (u.residualStress !== null)
      out.push(`Residual stress ${formatNumber(u.residualStress.value)} MPa.`)
  }
  return out
}

/** A static solve's numbers with the verdict that judged them. */
type StaticView = StaticResults & { readonly verdict: { readonly outcome: VerdictOutcome } }

const isFailure = (o: VerdictOutcome): boolean => VERDICT_PASS[o] === false

/**
 * Which criteria the headline names: a failing headline names exactly the failing criteria; any
 * other names every criterion set, or the safety factor when none is (docs/ARCHITECTURE.md).
 */
function namedInHeadline(
  s: StaticView,
  limit: { readonly value: number } | null,
): { readonly safetyFactor: boolean; readonly displacement: boolean } {
  const { min, target } = s.peaks.safetyFactor
  const disp = s.peaks.displacement.value
  const sfFails = min !== null && ((target !== null && min < target) || min < 1)
  const dispFails = limit !== null && disp !== null && disp > limit.value
  if (isFailure(s.verdict.outcome)) return { safetyFactor: sfFails, displacement: dispFails }
  return {
    safetyFactor: target !== null || limit === null,
    displacement: limit !== null,
  }
}

type Limit = { readonly value: number; readonly text: string } | null

/** Each judged number with its limit, in the title's order, then what no criterion covers. */
function factsOf(s: StaticView, order: readonly CriterionState[], limit: Limit): string[] {
  const sf = s.peaks.safetyFactor
  const disp = s.peaks.displacement.value
  const out: string[] = []
  const say = (id: CriterionState["id"]) => {
    if (id === "displacement" && disp !== null)
      out.push(
        `Displacement ${formatNumber(disp, 3)} mm${limit ? `, limit ${tidyNumbers(limit.text)}` : ""}.`,
      )
    if (id === "safetyFactor" && sf.min !== null)
      out.push(
        `Safety factor ${formatFactor(sf.min)}${sf.target !== null ? `, target ${formatNumber(sf.target)}` : ""}.`,
      )
  }
  for (const c of order) say(c.id)
  // The numbers no criterion judges follow, so the card always shows strength and stiffness.
  for (const id of ["safetyFactor", "displacement"] as const)
    if (!order.some((c) => c.id === id)) say(id)
  // With no safety factor, the stress is the only strength figure there is.
  if (sf.min === null && s.peaks.vonMises.value !== null)
    out.push(`Peak von Mises ${formatNumber(s.peaks.vonMises.value)} MPa.`)
  return out
}

/**
 * The card's lead: the numbers a criterion judges, in the title's order, and the safety factor
 * always (strength is the question). An unjudged displacement stays in the details and report.
 * "Safety factor 2.07 (target 2)."
 */
function cardFacts(s: StaticView, order: readonly CriterionState[], limit: Limit): string[] {
  const sf = s.peaks.safetyFactor
  const disp = s.peaks.displacement.value
  const out: string[] = []
  const say = (id: CriterionState["id"]) => {
    if (id === "displacement" && disp !== null && limit !== null)
      out.push(`Displacement ${formatNumber(disp, 3)} mm (limit ${tidyNumbers(limit.text)}).`)
    if (id === "safetyFactor" && sf.min !== null)
      out.push(
        `Safety factor ${formatFactor(sf.min)}${sf.target !== null ? ` (target ${formatNumber(sf.target)})` : ""}.`,
      )
  }
  for (const c of order) say(c.id)
  if (!order.some((c) => c.id === "safetyFactor")) say("safetyFactor")
  if (sf.min === null && s.peaks.vonMises.value !== null)
    out.push(`Peak von Mises ${formatNumber(s.peaks.vonMises.value)} MPa.`)
  return out
}

function figuresOf(
  s: StaticView,
  limit: { readonly value: number; readonly text: string } | null,
): string[] {
  const yieldStress = s.limits.yield
  const vm = s.peaks.vonMises
  const disp = s.peaks.displacement
  const sf = s.peaks.safetyFactor.min
  const named = namedInHeadline(s, limit)
  const parts: string[] = []
  if (sf !== null && !named.safetyFactor) parts.push(`safety factor ${formatFactor(sf)}`)
  if (vm.value !== null)
    parts.push(
      `von Mises ${formatNumber(vm.value)} MPa${yieldStress !== null ? ` of ${formatNumber(yieldStress)} yield` : ""}`,
    )
  if (disp.value !== null && !named.displacement)
    parts.push(
      `displacement ${formatNumber(disp.value, 3)} mm${limit ? ` of ${tidyNumbers(limit.text)}` : ""}`,
    )
  return parts
}

/** What the verdict card shows of a type's numbers. */
export interface VerdictNumbers {
  /** The judged criteria, failures first: the card's title names them. */
  readonly order: readonly CriterionState[]
  readonly facts: readonly string[]
  /** What the card leads with: only the judged numbers, the safety factor always (cardFacts). */
  readonly brief: readonly string[]
  readonly figures: readonly string[]
  readonly singular: readonly SingularSpot[]
}

/** A static solve's numbers, judged against the limits it was solved with. */
const staticNumbers = (s: StaticView, nonlinear: NonlinearResult | null = null): VerdictNumbers => {
  const limit = s.limits.maxDisplacement
  const plastic = plasticOf(nonlinear)
  const order = verdictCriteria({
    criteria: { targetSafetyFactor: s.peaks.safetyFactor.target, maxDisplacement: limit },
    minSf: s.peaks.safetyFactor.min,
    displacement: s.peaks.displacement.value ?? 0,
    ...(plastic === null ? {} : { plastic }),
  })
  // A plastic run is judged by its plastic strain: it leads, before the stress numbers.
  const lead = plasticFacts(nonlinear)
  return {
    order,
    facts: [...lead, ...factsOf(s, order, limit)],
    brief: [...lead, ...cardFacts(s, order, limit)],
    figures: figuresOf(s, limit),
    singular: s.singularities.map((x, i) => ({
      key: `${x.at.join()}-${i}`,
      name: singularName(x),
      place: capitalise(x.region),
      evidence:
        x.stress === null
          ? `${formatGrowth(x.growthPct)} on refinement`
          : `${formatRefinement(x.stress)}, ${formatGrowth(x.growthPct)}`,
      why: tidyNumbers(x.why),
      advice: tidyNumbers(x.advice),
      at: x.at,
      fix: x.fix ?? null,
    })),
  }
}

/** No solver writes these types yet (wave 0): the card shows their lead numbers as facts. */
const factsOnly = (facts: readonly string[]): VerdictNumbers => ({
  brief: facts,
  order: [],
  facts,
  figures: [],
  singular: [],
})

export const VERDICT_NUMBERS: SummaryTable<VerdictNumbers> = {
  static: (s) => staticNumbers(s, s.nonlinear ?? null),
  modal: (s) =>
    factsOnly(s.modes.slice(0, 3).map((m) => `Mode ${m.n} ${formatNumber(m.frequency)} Hz.`)),
  buckling: (s) =>
    factsOnly(s.factors.slice(0, 1).map((f) => `Load factor ${formatFactor(f.factor)}.`)),
  thermal: (s) => factsOnly([`Peak temperature ${formatNumber(s.temperature.max.value)} °C.`]),
  thermalStress: (s) => staticNumbers({ ...s.static, verdict: s.verdict }),
  transientThermal: (s) =>
    factsOnly([`Peak temperature ${formatNumber(s.temperature.max.value)} °C.`]),
  fatigue: (s) =>
    factsOnly(
      s.life.min === null ? [] : [`Shortest life about ${formatNumber(s.life.min.value)} cycles.`],
    ),
}
