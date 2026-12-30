import { Effect, Schema, Struct } from "effect"
import { CRITERION_FIELDS, CRITERION_KEYS, type CriterionKey } from "./analysis"
import { cyclesText, formatFactor, formatNumber } from "./format"

/*
 * A run's verdict as the design loop keeps it: what it said, the criteria it was judged against
 * and what the run measured for each. While the criteria stand, the verdict decides. Once one
 * changes, each criterion is judged again from its measured value, and one that value cannot
 * answer asks for a new run rather than guess. Both tables are keyed by criterion, so a new one
 * does not compile until it says how a changed target is judged.
 */

/** A study's criteria, whatever its type: a key is absent when the type has none or it is unset. */
const StudyCriteriaSchema = Schema.Struct(
  Struct.map(
    { ...CRITERION_FIELDS, targetSafetyFactor: Schema.NullOr(Schema.Finite) },
    Schema.optionalKey,
  ),
)
export type StudyCriteria = typeof StudyCriteriaSchema.Type

const Measured = Schema.NullOr(Schema.Finite)

/** What a run measured for each criterion; null when it measured nothing that answers it. */
const ReadingsSchema = Schema.Struct({
  /** The safety factor judged, bolts included, and the least that holds with no target set. */
  targetSafetyFactor: Schema.NullOr(Schema.Struct({ value: Measured, floor: Measured })),
  /** mm */
  maxDisplacement: Measured,
  /** Every preloaded joint stayed closed; null when the model cannot show it. */
  noSeparation: Schema.NullOr(Schema.Boolean),
  /**
   * The governing plastic strain and its limit. `largest`: no other body may have strained more,
   * so it can be held to another limit.
   */
  maxPlasticStrain: Schema.NullOr(
    Schema.Struct({ value: Schema.Finite, limit: Schema.Finite, largest: Schema.Boolean }),
  ),
  /** Hz: the first elastic mode, and every mode found. */
  minFrequency: Measured,
  avoid: Schema.NullOr(Schema.Array(Schema.Finite)),
  /** The load factor at which it buckles or, if sooner, yields. */
  minLoadFactor: Measured,
  /** °C */
  maxTemperature: Measured,
  /** No study type judges it yet. */
  excitation: Schema.Null,
  /**
   * The life in cycles: at least `from` and at most `to` (null: the data do not say, or it has no
   * end), and the cycles its safety factor was found at. Null for a spectrum, whose own blocks say
   * what it must last.
   */
  minLife: Schema.NullOr(Schema.Struct({ from: Schema.Finite, to: Measured, judgedAt: Measured })),
} satisfies { readonly [K in CriterionKey]: Schema.Top })
export type CriterionReadings = typeof ReadingsSchema.Type

/** No reading at all: what a study type spreads its own over. */
export const NO_READINGS: CriterionReadings = {
  targetSafetyFactor: null,
  maxDisplacement: null,
  noSeparation: null,
  maxPlasticStrain: null,
  minFrequency: null,
  avoid: null,
  minLoadFactor: null,
  maxTemperature: null,
  excitation: null,
  minLife: null,
}

/** The criteria a verdict failed on. Empty when it fails whatever the targets are set to. */
export const MissedSchema = Schema.Array(Schema.Literals(CRITERION_KEYS)).pipe(
  Schema.withDecodingDefaultKey(Effect.succeed([])),
)

export const KeptVerdictSchema = Schema.Struct({
  pass: Schema.NullOr(Schema.Boolean),
  headline: Schema.String,
  missed: Schema.Array(Schema.Literals(CRITERION_KEYS)),
  /** Why it is below company standard, whatever its targets; null when it is not. */
  belowStandard: Schema.NullOr(Schema.String),
  /** The criteria the run was judged against, a company minimum included. */
  criteria: StudyCriteriaSchema,
  readings: ReadingsSchema,
}).annotate({ identifier: "KeptVerdict" })
export type KeptVerdict = typeof KeptVerdictSchema.Type

/** Why a candidate cannot be best: the phrase replies print after "it", and its few-word form. */
export interface Why {
  readonly reason: string
  readonly brief: string
}

/** A criterion judged from a kept reading: met, missed with the reason, or only a run can say. */
type Judged = "met" | "unknown" | { readonly missed: string }

/** Judge one criterion as `now` sets it; unset, null or empty is met unless a floor stands. */
const JUDGE: {
  readonly [K in CriterionKey]: (now: StudyCriteria, readings: CriterionReadings) => Judged
} = {
  targetSafetyFactor: ({ targetSafetyFactor: target = null, minLife = null }, r) => {
    const life = r.minLife
    // A fatigue factor belongs to the life it was found at; at 1, the life itself decides.
    if (life !== null) {
      if (minLife === null) return "met"
      if (minLife.value !== life.judgedAt) return target === null ? "met" : "unknown"
    }
    const reading = r.targetSafetyFactor
    const least = target ?? reading?.floor ?? null
    if (least === null) return "met"
    if (reading === null || reading.value === null) return target === null ? "met" : "unknown"
    return reading.value >= least
      ? "met"
      : {
          missed: `has a safety factor of ${formatFactor(reading.value)}, below ${target === null ? formatNumber(least) : `the target of ${formatNumber(least)}`}`,
        }
  },
  maxDisplacement: ({ maxDisplacement: limit = null }, { maxDisplacement: moved }) =>
    limit === null
      ? "met"
      : moved === null
        ? "unknown"
        : moved <= limit.value
          ? "met"
          : { missed: `moves ${formatNumber(moved, 3)} mm, over the ${limit.text} limit` },
  noSeparation: ({ noSeparation: asked = null }, { noSeparation: closed }) =>
    asked !== true || closed === true
      ? "met"
      : closed === null
        ? "unknown"
        : { missed: "has a bolted joint that separates" },
  maxPlasticStrain: ({ maxPlasticStrain: own = null }, { maxPlasticStrain: strain }) => {
    if (strain === null) return "met"
    const limit = own ?? strain.limit
    if (strain.value > limit)
      return {
        missed: `has ${formatNumber(strain.value * 100, 2)}% plastic strain, above the ${formatNumber(limit * 100, 2)}% limit`,
      }
    return strain.largest || limit === strain.limit ? "met" : "unknown"
  },
  minFrequency: ({ minFrequency: least = null }, { minFrequency: first }) =>
    least === null
      ? "met"
      : first === null
        ? "unknown"
        : first >= least.value
          ? "met"
          : {
              missed: `has a first mode of ${formatNumber(first)} Hz, below the ${least.text} minimum`,
            },
  avoid: ({ avoid: bands = [] }, { avoid: modes }) => {
    if (bands.length === 0) return "met"
    if (modes === null) return "unknown"
    for (const band of bands) {
      const inside = modes.find((f) => f >= band.from.value && f <= band.to.value)
      if (inside !== undefined)
        return {
          missed: `has a mode at ${formatNumber(inside)} Hz, inside the band from ${band.from.text} to ${band.to.text}`,
        }
    }
    return "met"
  },
  minLoadFactor: ({ minLoadFactor: least = null }, { minLoadFactor: factor }) =>
    least === null
      ? "met"
      : factor === null
        ? "unknown"
        : factor >= least
          ? "met"
          : {
              missed: `carries ${formatFactor(factor)}× the load, below the target of ${formatNumber(least)}`,
            },
  maxTemperature: ({ maxTemperature: limit = null }, { maxTemperature: hottest }) =>
    limit === null
      ? "met"
      : hottest === null
        ? "unknown"
        : hottest <= limit.value
          ? "met"
          : { missed: `reaches ${formatNumber(hottest)} °C, over the ${limit.text} limit` },
  excitation: ({ excitation = null }) => (excitation === null ? "met" : "unknown"),
  minLife: ({ minLife: asked = null }, { minLife: life }) => {
    if (asked === null || life === null || life.from >= asked.value) return "met"
    return life.to === null || life.to >= asked.value
      ? "unknown"
      : { missed: `lasts ${cyclesText(life.to)} cycles, short of ${asked.text}` }
  },
}

/** A missed criterion in a few words, for a table cell. */
const BRIEF: { readonly [K in CriterionKey]: string } = {
  targetSafetyFactor: "below target",
  maxDisplacement: "over the displacement limit",
  noSeparation: "a joint separates",
  maxPlasticStrain: "over the plastic strain limit",
  minFrequency: "below the minimum frequency",
  avoid: "a mode in a band to avoid",
  minLoadFactor: "below target",
  maxTemperature: "over the temperature limit",
  excitation: "shaken near a mode",
  minLife: "too short a life",
}

const RERUN: Why = {
  reason: "was not run against the targets as they are now; run this version again to count it",
  brief: "needs a re-run",
}

/** "Fails: the hottest point is 100 °C." as a phrase: "fails: the hottest point is 100 °C". */
const asPhrase = (headline: string): string => {
  const said = headline.replace(/^No verdict: /, "").replace(/\.$/, "")
  return `${said.charAt(0).toLowerCase()}${said.slice(1)}`
}

const sameCriteria = (a: StudyCriteria, b: StudyCriteria): boolean =>
  CRITERION_KEYS.every((k) => {
    const unset = k === "avoid" ? [] : null
    return JSON.stringify(a[k] ?? unset) === JSON.stringify(b[k] ?? unset)
  })

/** Why a run's verdict keeps its version from being best under the criteria `now`; null: it does not. */
export const whyVerdict = (kept: KeptVerdict, now: StudyCriteria): Why | null => {
  const same = sameCriteria(kept.criteria, now)
  const [worst] = kept.missed
  if (kept.pass === false && same && worst !== undefined)
    return { reason: asPhrase(kept.headline), brief: BRIEF[worst] }
  if (kept.belowStandard !== null)
    return {
      reason: `is below company standard: ${kept.belowStandard.replace(/\.$/, "")}`,
      brief: "below company standard",
    }
  // A failure no criterion explains (it buckles, it yields on the first cycle) outlasts any target.
  if (kept.pass === false && worst === undefined)
    return { reason: asPhrase(kept.headline), brief: "fails" }
  const judged = CRITERION_KEYS.map((key) => ({ key, is: JUDGE[key](now, kept.readings) }))
  for (const { key, is } of judged)
    if (typeof is === "object") return { reason: is.missed, brief: BRIEF[key] }
  if (!judged.some((j) => j.is === "unknown")) return null
  // Judged against these very criteria, a run says itself why it has no verdict.
  return same
    ? { reason: `has no verdict: ${asPhrase(kept.headline)}`, brief: "no verdict" }
    : RERUN
}
