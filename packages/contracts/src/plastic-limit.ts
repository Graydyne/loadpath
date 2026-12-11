import { Schema } from "effect"
import { formatNumber } from "./format"

/*
 * The plastic strain a run with plasticity is judged against, and where it came from (PRD H10,
 * docs/RESULTS-METHOD.md "Plastic strain"). A study's own `maxPlasticStrain` always wins. Without
 * one the limit is the lower of 5% and half the material's elongation at break, when the library
 * cites that elongation; with no cited elongation it is 5%, a value taken from steel.
 *
 * 5% is EN 1993-1-5:2006 Annex C (C.8, note 2): the limit on principal strain it recommends for
 * plastic design of steel members by finite elements. Steel stretches 20% or more before it
 * breaks; a 7075-T6 sheet stretches 8%, so 5% would leave it little margin. Half the elongation
 * keeps the same kind of margin to breaking that 5% keeps for steel.
 */

/** EN 1993-1-5 Annex C's 5%: the default when it is below half the elongation, or no elongation is known. */
export const DEFAULT_PLASTIC_STRAIN_LIMIT = 0.05

/** The share of the elongation at break a default limit allows. */
export const ELONGATION_SHARE = 0.5

const Fraction = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))

export const PlasticLimitSchema = Schema.Union([
  /** The study's own `maxPlasticStrain`. */
  Schema.Struct({ from: Schema.Literal("study"), value: Fraction }),
  /** Half the material's cited elongation at break, being below 5%. */
  Schema.Struct({
    from: Schema.Literal("elongation"),
    value: Fraction,
    material: Schema.String,
    elongation: Fraction,
    source: Schema.String,
  }),
  /** EN 1993-1-5's 5%, the material's cited elongation being at least 10%. */
  Schema.Struct({
    from: Schema.Literal("code"),
    value: Fraction,
    material: Schema.String,
    elongation: Fraction,
    source: Schema.String,
  }),
  /** EN 1993-1-5's 5%, taken from steel: the material's elongation is not known. */
  Schema.Struct({ from: Schema.Literal("steelDefault"), value: Fraction, material: Schema.String }),
]).annotate({ identifier: "PlasticLimit" })
export type PlasticLimit = typeof PlasticLimitSchema.Type

/** A material's elongation at break, a fraction, with the source that gives it. */
export interface Elongation {
  readonly value: number
  readonly source: string
}

/** The limit a plastic run is judged against: the study's own, else the material's default. */
export const plasticLimitOf = (
  own: number | null,
  material: { readonly name: string; readonly elongation?: Elongation | null },
): PlasticLimit => {
  if (own !== null) return { from: "study", value: own }
  const e = material.elongation ?? null
  if (e === null)
    return { from: "steelDefault", value: DEFAULT_PLASTIC_STRAIN_LIMIT, material: material.name }
  const half = e.value * ELONGATION_SHARE
  const cited = { material: material.name, elongation: e.value, source: e.source }
  return half < DEFAULT_PLASTIC_STRAIN_LIMIT
    ? { from: "elongation", value: half, ...cited }
    : { from: "code", value: DEFAULT_PLASTIC_STRAIN_LIMIT, ...cited }
}

const percent = (v: number): string => `${formatNumber(v * 100, 2)}%`

/** The limit in the verdict's own words: "the 4% limit, half its elongation at break". */
export const plasticLimitWords = (limit: PlasticLimit): string => {
  const v = percent(limit.value)
  switch (limit.from) {
    case "study":
      return `the study's ${v} limit`
    case "elongation":
      return `the ${v} limit, half its elongation at break`
    case "code":
      return `the ${v} limit`
    case "steelDefault":
      return `the ${v} default limit, taken from steel`
  }
}

/** Where the limit came from, in a few words for a report's table: "half the 8% elongation at break (…)". */
export const plasticLimitBasis = (limit: PlasticLimit): string => {
  switch (limit.from) {
    case "study":
      return "set by the study"
    case "elongation":
      return `half the ${percent(limit.elongation)} elongation at break (${limit.source})`
    case "code":
      return `EN 1993-1-5 Annex C, below half the ${percent(limit.elongation)} elongation at break (${limit.source})`
    case "steelDefault":
      return "a default taken from steel (EN 1993-1-5 Annex C): the elongation at break is not known"
  }
}

/** Where the limit came from, in a sentence for the notes and the report. */
export const plasticLimitSource = (limit: PlasticLimit): string => {
  const v = percent(limit.value)
  switch (limit.from) {
    case "study":
      return `Plastic strain is judged against the study's own ${v} limit (maxPlasticStrain).`
    case "elongation":
      return `Plastic strain is judged against ${v}, half the ${percent(limit.elongation)} elongation at break of ${limit.material} (${limit.source}); set your own with maxPlasticStrain.`
    case "code":
      return `Plastic strain is judged against ${v}, the limit EN 1993-1-5 Annex C recommends for steel, below half the ${percent(limit.elongation)} elongation at break of ${limit.material} (${limit.source}); set your own with maxPlasticStrain.`
    case "steelDefault":
      return `Plastic strain is judged against ${v}, a default taken from steel (EN 1993-1-5 Annex C): the elongation at break of ${limit.material} is not known, and a less ductile metal may break sooner. Set your own with maxPlasticStrain.`
  }
}
