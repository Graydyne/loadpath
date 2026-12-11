import {
  ANALYSIS_FIELDS,
  ANALYSIS_TYPES,
  type AnalysisSettings,
  type AnalysisTable,
  type NonlinearResult,
  type AnalysisType,
  type HeatBoundaryRow,
  type HeatResults,
  type ResultField,
  type StaticResults,
  type SummaryOf,
  type SummaryTable,
  type ThermalSummary,
  type VerdictOutcome,
  cyclesText,
  formatFactor,
  lifeText,
  formatGrowth,
  formatRefinement,
  singularName,
  formatNumber,
  matchAnalysis,
  tidyNumbers,
} from "@loadpath/contracts"
import {
  ANALYSIS_KIND,
  type CriterionState,
  type PlasticVerdictInput,
  VERDICT_PASS,
  strainText,
  durationWords,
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
  fatigue: (a) =>
    a.blocks.length > 0
      ? `Spectrum of ${a.blocks.length} blocks`
      : a.criteria.minLife === null
        ? null
        : `Life at least ${a.criteria.minLife.text} cycles${a.criteria.targetSafetyFactor === null ? "" : `, safety factor ${formatNumber(a.criteria.targetSafetyFactor)}`}`,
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
  /** Heat through each thermal boundary, for a run that solved heat; null otherwise. */
  readonly heat: HeatBudget | null
  /** The hottest and coldest point over time, for a transient run; null otherwise. */
  readonly history: TemperatureHistory | null
  /**
   * The type judges the hottest point against a temperature limit: a failure no other criterion
   * explains is a failure on temperature ("Fails on temperature").
   */
  readonly judgesTemperature: boolean
}

/** "Where the heat goes": one row per thermal boundary, W formatted, positive into the part. */
export interface HeatBudget {
  readonly rows: readonly { readonly key: string; readonly name: string; readonly heat: string }[]
  /** The heat in, all boundaries together: "15.0 W". */
  readonly in: string
}

/** A transient run's hottest and coldest point at each solved instant. */
export interface TemperatureHistory {
  /** s, °C. */
  readonly points: readonly {
    readonly time: number
    readonly max: number
    readonly min: number
  }[]
  /** s: how long the run is. */
  readonly duration: number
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
    heat: null,
    history: null,
    judgesTemperature: false,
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
  heat: null,
  history: null,
  judgesTemperature: false,
})

/** "71 °C", "71.4 °C": a temperature as the card and the legend print it. */
const celsius = (v: number): string => `${formatNumber(v, 3)} °C`
/** "15.0 W": a heat flow in watts, to three figures. */
const watts = (v: number): string => `${formatNumber(Math.abs(v) < 1e-9 ? 0 : v, 3)} W`

/** "Where the heat goes": heat through each boundary, W, positive into the part. */
const heatBudget = (boundaries: readonly HeatBoundaryRow[], heatIn: number): HeatBudget => ({
  rows: boundaries.map((b) => ({ key: b.itemId, name: b.name, heat: watts(b.heat) })),
  in: watts(heatIn),
})

/** A steady heat solve's card: its hottest point, the heat in and how well in and out agree. */
const heatFacts = (h: HeatResults): string[] => [
  `Hottest ${celsius(h.temperature.max.value)}.`,
  `${watts(h.balance.in)} in.`,
]

const thermalNumbers = (s: ThermalSummary): VerdictNumbers => ({
  ...factsOnly(heatFacts(s)),
  facts: [
    `Hottest ${celsius(s.temperature.max.value)}, coldest ${celsius(s.temperature.min.value)}.`,
    `${watts(s.balance.in)} in, ${watts(Math.abs(s.balance.out))} out.`,
  ],
  heat: heatBudget(s.boundaries, s.balance.in),
  judgesTemperature: true,
})

/** Thermal stress: static's numbers, with the temperatures the stress came from. */
const thermalStressNumbers = (s: SummaryOf<"thermalStress">): VerdictNumbers => {
  const stat = staticNumbers({ ...s.static, verdict: s.verdict })
  const range = `Temperatures ${formatNumber(s.temperature.min.value, 3)} to ${celsius(s.temperature.max.value)}.`
  return {
    ...stat,
    brief: [...stat.brief, range],
    facts: [...stat.facts, range],
    heat: s.heat === null ? null : heatBudget(s.heat.boundaries, s.heat.balance.in),
    judgesTemperature: true,
  }
}

/** Transient: the peak and when, and when it first passed the limit. */
const transientNumbers = (s: SummaryOf<"transientThermal">): VerdictNumbers => {
  const peak = `Peaks at ${celsius(s.temperature.max.value)} after ${durationWords(s.temperature.time)}.`
  const over =
    s.firstExceeds === null
      ? []
      : [`First over the limit at ${durationWords(s.firstExceeds.time)}.`]
  return {
    ...factsOnly([peak, ...over]),
    // At the end of the run: what still flows through each boundary.
    heat: heatBudget(
      s.boundaries,
      s.boundaries.reduce((n, b) => n + Math.max(0, b.heat), 0),
    ),
    history: { points: s.history, duration: s.duration },
    judgesTemperature: true,
  }
}

export const VERDICT_NUMBERS: SummaryTable<VerdictNumbers> = {
  static: (s) => staticNumbers(s, s.nonlinear ?? null),
  modal: (s) =>
    factsOnly(s.modes.slice(0, 3).map((m) => `Mode ${m.n} ${formatNumber(m.frequency)} Hz.`)),
  buckling: (s) =>
    factsOnly(s.factors.slice(0, 1).map((f) => `Load factor ${formatFactor(f.factor)}.`)),
  thermal: thermalNumbers,
  thermalStress: thermalStressNumbers,
  transientThermal: transientNumbers,
  fatigue: (s) => {
    const facts = [
      `Life ${lifeText(s.life)}${s.required === null ? "" : ` (required ${cyclesText(s.required)})`}.`,
      ...(s.safetyFactor === null
        ? []
        : [
            `Fatigue safety factor ${formatFactor(s.safetyFactor)} (target ${formatNumber(s.target)}).`,
          ]),
      ...(s.damage === null || s.blocks.length < 2
        ? []
        : [`Miner's damage ${formatNumber(s.damage, 2)} of 1.`]),
    ]
    return {
      ...factsOnly(facts),
      singular: staticNumbers({ ...s.static, verdict: s.verdict }).singular,
    }
  },
}

/** A setting of the study's type that the Targets panel edits beside its criteria. */
export interface TypeSetting {
  /** The study.set `analysis` key it is sent as. */
  readonly key: "referenceTemperature" | "duration" | "initialTemperature"
  readonly label: string
  /** What it means, for the field's tooltip. */
  readonly help: string
  readonly dimension: "temperature" | "time"
  /** As stored: "20 °C", "600 s". */
  readonly value: string
}

/**
 * How the app offers each type. `offered`: the app can set it up and draw its results, so the
 * study type menu lists it (greyed while this build has no solver for it). `firstPlot`: what a
 * finished run opens on.
 */
interface AnalysisUi {
  readonly offered: boolean
  /** One sentence on what it answers, for its row's tooltip in the type menu. */
  readonly about: string
  readonly firstPlot: ResultField
}

export const ANALYSIS_UI = {
  static: {
    offered: true,
    about: "Stress and displacement under steady loads.",
    firstPlot: "vonMises",
  },
  modal: { offered: false, about: "Natural frequencies and mode shapes.", firstPlot: "vonMises" },
  buckling: { offered: false, about: "The load at which the part buckles.", firstPlot: "vonMises" },
  thermal: {
    offered: true,
    about: "Temperatures once the heat flow has settled.",
    firstPlot: "temperature",
  },
  thermalStress: {
    offered: true,
    about: "Stress from temperatures and loads together.",
    firstPlot: "vonMises",
  },
  transientThermal: {
    offered: true,
    about: "How temperatures change over time from a start temperature.",
    firstPlot: "temperature",
  },
  fatigue: { offered: true, about: "Life under a repeated load.", firstPlot: "vonMises" },
} as const satisfies { readonly [K in AnalysisType]: AnalysisUi }

/** The types the study type menu lists. */
export type OfferedType = {
  [K in AnalysisType]: (typeof ANALYSIS_UI)[K]["offered"] extends true ? K : never
}[AnalysisType]

const isOffered = (type: AnalysisType): type is OfferedType => ANALYSIS_UI[type].offered

/** The study type menu: every type the app offers, available or greyed, in the contract's order. */
export const STUDY_TYPES: readonly {
  readonly type: OfferedType
  readonly title: string
  readonly about: string
  readonly available: boolean
}[] = ANALYSIS_TYPES.filter(isOffered).map((type) => ({
  type,
  title: ANALYSIS_KIND[type].title,
  about: ANALYSIS_UI[type].about,
  available: ANALYSIS_KIND[type].available,
}))

const REFERENCE = (value: string): TypeSetting => ({
  key: "referenceTemperature",
  label: "Stress-free at",
  help: "The temperature at which the part has no thermal stress: usually the temperature it was assembled at.",
  dimension: "temperature",
  value,
})

/** The settings of a type the Targets panel edits, as stored now. */
const SETTINGS: AnalysisTable<readonly TypeSetting[]> = {
  static: () => [],
  modal: () => [],
  buckling: () => [],
  thermal: () => [],
  thermalStress: (a) => [REFERENCE(a.referenceTemperature.text)],
  transientThermal: (a) => [
    {
      key: "duration",
      label: "Run for",
      help: "How long the heating runs, from the start temperature.",
      dimension: "time",
      value: a.duration.text,
    },
    {
      key: "initialTemperature",
      label: "Start at",
      help: "The whole part's temperature when the heating starts.",
      dimension: "temperature",
      value: a.initialTemperature.text,
    },
  ],
  fatigue: () => [],
}

export const typeSettings = (analysis: AnalysisSettings): readonly TypeSetting[] =>
  matchAnalysis(analysis, SETTINGS)

type Limit2 = { readonly value: number; readonly text: string } | null

/** The hottest a point may get, °C, when the type judges temperature and a limit is set. */
const TEMPERATURE_LIMIT: AnalysisTable<Limit2> = {
  static: () => null,
  modal: () => null,
  buckling: () => null,
  thermal: (a) => a.criteria.maxTemperature,
  thermalStress: (a) => a.criteria.maxTemperature,
  transientThermal: (a) => a.criteria.maxTemperature,
  fatigue: () => null,
}

export const temperatureLimitOf = (analysis: AnalysisSettings): Limit2 =>
  matchAnalysis(analysis, TEMPERATURE_LIMIT)

/** The Results folder's plots, in the tree's order: the heat solve's first, then the stress. */
const TREE_PLOTS: readonly ResultField[] = [
  "damage",
  "temperature",
  "heatFlux",
  "vonMises",
  "displacement",
  "safetyFactor",
  "error",
]

/** The plots a run of this type lists in the Results folder. */
export const resultPlots = (type: AnalysisType): readonly ResultField[] =>
  TREE_PLOTS.filter((p) => ANALYSIS_FIELDS[type].includes(p))

/** Whether a run of this type has the plot at all (render, view.set and the menus agree). */
export const hasPlot = (type: AnalysisType, plot: ResultField): boolean =>
  ANALYSIS_FIELDS[type].includes(plot)
