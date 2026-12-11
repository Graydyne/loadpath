import { Record as Rec, Result, Struct } from "effect"
import { type FatigueData, type HandbookCurve } from "./material-fatigue"
import {
  type PlasticCurveData,
  PROPORTIONAL_LIMIT_STRAIN,
  rambergOsgoodPoints,
} from "./material-plastic"
import type { Elongation } from "./plastic-limit"
import { formatNumber } from "./format"
import {
  type Cited,
  type MaterialFamily,
  type MaterialRow,
  type Missing,
  type Ref,
  type StrengthBasis,
} from "./material-row-kit"
import { FIRST_ROWS } from "./material-rows"
import { LIGHT_ROWS } from "./material-rows-light"
import { NICKEL_COPPER_ROWS } from "./material-rows-nickel-copper"
import { STEEL_ROWS } from "./material-rows-steel"
import { MATERIAL_SOURCES, type MaterialSource } from "./material-sources"
import type {
  Celsius,
  Dimension,
  InternalUnits,
  Megapascals,
  PerKelvin,
  SpecificHeat,
  TonnesPerCubicMillimetre,
  WattsPerMetreKelvin,
} from "./units"
import { inUnits, parseQuantity } from "./units"

export type {
  BasquinCurve,
  EnduranceCurve,
  FatigueData,
  FatigueTest,
  HandbookCurve,
  PointsCurve,
  SNCurve,
  StressCycle,
} from "./material-fatigue"
export {
  type PlasticCurve,
  type PlasticCurveData,
  type PlasticCurveJson,
  type PlasticPoint,
  PLASTIC_CURVE_MAX_POINTS,
  PlasticCurveSchema,
  curveEnd,
  plasticCurveData,
} from "./material-plastic"
export { cyclesToFailure } from "./material-fatigue"
export { MATERIAL_FAMILIES } from "./material-row-kit"
export type { MaterialFamily, StrengthBasis } from "./material-row-kit"
export { MATERIAL_SOURCES, type MaterialSource, type MaterialSourceId } from "./material-sources"

/** Linear elastic, isotropic material in internal units. */
export interface MaterialProperties {
  readonly name: string
  readonly E: Megapascals
  readonly nu: number
  readonly density: TonnesPerCubicMillimetre
  /** Tensile yield strength (for plastics: tensile strength at yield). Null if unknown. */
  readonly yield: Megapascals | null
  /**
   * True for additively manufactured plastics. Printed parts are weaker across layers than the
   * isotropic values below suggest, so verdicts must say the result is optimistic.
   */
  readonly printed: boolean
  /** Ultimate tensile strength. */
  readonly ultimate?: Megapascals
  /**
   * Elongation at break, a fraction, with its source; absent or null when no source gives it. Sets
   * the default plastic-strain limit (`plasticLimitOf`).
   */
  readonly elongation?: Elongation | null
  /** Linear coefficient of thermal expansion near room temperature; null when not known. */
  readonly thermalExpansion?: PerKelvin | null
  /** Thermal conductivity near room temperature; null when not known. */
  readonly thermalConductivity?: WattsPerMetreKelvin | null
  /** Specific heat near room temperature; null when not known. */
  readonly specificHeat?: SpecificHeat | null
  /**
   * The temperature the thermal values hold at and a mean expansion coefficient is measured from;
   * absent: room temperature, 20 °C (`thermalReferenceOf`).
   */
  readonly thermalReference?: Celsius
  /** A stress-life curve for smooth specimens, where a public source publishes one. */
  readonly fatigue?: FatigueData
  /**
   * The true stress-strain curve past yield, with its source, for studies with plasticity. Absent
   * when no source gives one: such a study is refused, never solved on an invented curve.
   */
  readonly plastic?: PlasticCurveData
}

/** The properties every library value is cited for. */
export type CitedProperty =
  | "E"
  | "nu"
  | "density"
  | "yield"
  | "ultimate"
  | "elongation"
  | "thermalExpansion"
  | "thermalConductivity"
  | "specificHeat"
  | "thermalReference"

/**
 * Where a value comes from. For a value the library leaves out (no yield point, or no public
 * source yet), `source` is null and `at` says why.
 */
export interface Citation {
  readonly source: MaterialSource | null
  /** Table or figure, page, and the column the value was taken from; or why there is no value. */
  readonly at: string
}

export interface LibraryMaterial extends MaterialProperties {
  readonly id: MaterialId
  readonly family: MaterialFamily
  readonly aliases: readonly string[]
  readonly ultimate: Megapascals
  readonly elongation: Elongation | null
  readonly thermalExpansion: PerKelvin | null
  readonly thermalConductivity: WattsPerMetreKelvin | null
  readonly specificHeat: SpecificHeat | null
  readonly thermalReference: Celsius
  /** Whether yield and ultimate are design minimums or typical values. */
  readonly yieldBasis: StrengthBasis | null
  readonly ultimateBasis: StrengthBasis
  readonly citations: Readonly<Record<CitedProperty, Citation>>
  /** A handbook stress-life curve, where a public source publishes one. */
  readonly fatigue?: FatigueData & { readonly curve: HandbookCurve }
  /** The fatigue curve's citation, when the material has one. */
  readonly fatigueCitation: Citation | null
  /** A typical stress-strain curve from MIL-HDBK-5J, where the handbook draws one. */
  readonly plastic?: PlasticCurveData
  /** The stress-strain curve's citation, when the material has one. */
  readonly plasticCitation: Citation | null
  /** Caveats to read before trusting the values. */
  readonly notes: readonly string[]
  /** One line naming the sources, for reports: "MIL-HDBK-5J (2003); NIST cryogenic material properties". */
  readonly source: string
}

/** Every library row: the first table, then the rows added for breadth. Ids never change. */
const MATERIAL_ROWS = { ...FIRST_ROWS, ...LIGHT_ROWS, ...STEEL_ROWS, ...NICKEL_COPPER_ROWS }

export type MaterialId = keyof typeof MATERIAL_ROWS
export const MATERIAL_IDS: readonly MaterialId[] = Struct.keys(MATERIAL_ROWS)

const ROWS: Readonly<Record<MaterialId, MaterialRow>> = MATERIAL_ROWS

/** A malformed table entry is a programming error, caught by the library's own tests at load. */
const parse = <D extends Dimension>(
  id: MaterialId,
  property: string,
  cited: Cited,
  dimension: D,
): InternalUnits[D] =>
  Result.getOrElse(parseQuantity(cited.value, dimension, "positive"), (e) => {
    throw new Error(`Material table entry ${id}.${property} is malformed: ${e.message}`)
  }).value

const cite = (c: { readonly ref: Ref } | Missing): Citation =>
  "why" in c
    ? { source: null, at: c.why }
    : { source: MATERIAL_SOURCES[c.ref.source], at: c.ref.at }

const parseOrNull = <D extends Dimension>(
  id: MaterialId,
  property: string,
  value: Cited | Missing,
  dimension: D,
): InternalUnits[D] | null => ("why" in value ? null : parse(id, property, value, dimension))

/** Room temperature: where a material's thermal values hold when its source does not say. */
export const DEFAULT_THERMAL_REFERENCE: Celsius = inUnits("temperature", 20)

/** The temperature a material's thermal values hold at (MaterialProperties.thermalReference). */
export const thermalReferenceOf = (m: MaterialProperties): Celsius =>
  m.thermalReference ?? DEFAULT_THERMAL_REFERENCE

const fatigueFrom = (
  id: MaterialId,
  row: MaterialRow,
): (FatigueData & { readonly curve: HandbookCurve }) | undefined => {
  const f = row.fatigue
  if (f === undefined) return undefined
  // Restate a fit made in another stress unit in MPa: with S_unit = S_MPa / k,
  // log N = a − b·log((S_MPa − c·k) / k) = (a + b·log k) − b·log(S_MPa − c·k).
  const k = parse(id, "fatigue.unit", { value: `1 ${f.unit}`, ref: f.ref }, "pressure")
  const a = f.a + f.b * Math.log10(k)
  const c = inUnits("pressure", f.c * k)
  const range = f.data.cycles
  const curve: HandbookCurve =
    f.kind === "equivalent-stress"
      ? { kind: f.kind, a, b: f.b, c, m: f.m, range, ratios: f.ratios }
      : { kind: f.kind, a, b: f.b, c, range }
  return { curve, conditions: f.conditions }
}

const summary = (row: MaterialRow): string => {
  const refs = [
    row.E,
    row.nu,
    row.density,
    row.yield,
    row.ultimate,
    row.thermalExpansion,
    row.thermalConductivity,
    row.specificHeat,
  ].flatMap((c) => ("why" in c ? [] : [c.ref.source]))
  const shorts = [...new Set(refs)].map((s) => MATERIAL_SOURCES[s].short)
  const basis = "basis" in row.yield ? row.yield.basis : row.ultimate.basis
  return `${shorts.join("; ")} (${basis === "minimum" ? "minimum" : "typical"} strengths).`
}

/** What every material with a library curve says about it. */
const TYPICAL_CURVE_NOTE =
  "Its stress-strain curve is MIL-HDBK-5J's typical curve, drawn to the product's average yield: plastic results on it are typical behaviour, not a design allowable."

const percentText = (strain: number): string => `${formatNumber(strain * 100, 2)}%`

/**
 * A row's MIL-HDBK-5J curve as true stress-strain points, with a source that names the figure and
 * says how the points were made from it.
 */
const plasticFrom = (id: MaterialId, row: MaterialRow): PlasticCurveData | undefined => {
  const p = row.plastic
  if (p === undefined) return undefined
  const E = parse(id, "E", row.E, "pressure")
  const yieldStrength = parse(id, "plastic.yield", { value: p.yield, ref: p.ref }, "pressure")
  const yieldWords =
    p.yieldFrom === "printed" ? `TYS ${p.yield}` : `TYS ${p.yield} read at its 0.2% offset`
  return {
    points: rambergOsgoodPoints({ E, yield: yieldStrength, n: p.n, upTo: p.upTo }),
    source: `${MATERIAL_SOURCES[p.ref.source].short}, ${p.ref.at}, ${p.curve}: typical curve, Ramberg–Osgood n = ${p.n}, ${yieldWords}; points from e = f/E + 0.002 (f/TYS)^n between the proportional limit (${percentText(PROPORTIONAL_LIMIT_STRAIN)} plastic strain) and the end of the drawn curve (${percentText(p.upTo)}), converted at constant volume to true stress σ = f (1 + e) and true plastic strain ln(1 + e) − σ/E.`,
    basis: "typical",
  }
}

/** A row's elongation as a fraction, with its source in one line ("MIL-HDBK-5J (2003), Table …"). */
const elongationFrom = (row: MaterialRow): Elongation | null =>
  "why" in row.elongation
    ? null
    : {
        value: row.elongation.percent / 100,
        source: `${MATERIAL_SOURCES[row.elongation.ref.source].short}, ${row.elongation.ref.at}`,
      }

const build = (id: MaterialId, row: MaterialRow): LibraryMaterial => {
  const fatigue = fatigueFrom(id, row)
  const plastic = plasticFrom(id, row)
  return {
    id,
    name: row.name,
    family: row.family,
    aliases: row.aliases,
    printed: row.printed,
    E: parse(id, "E", row.E, "pressure"),
    nu: row.nu.value,
    density: parse(id, "density", row.density, "density"),
    yield: parseOrNull(id, "yield", row.yield, "pressure"),
    yieldBasis: "basis" in row.yield ? row.yield.basis : null,
    ultimate: parse(id, "ultimate", row.ultimate, "pressure"),
    ultimateBasis: row.ultimate.basis,
    elongation: elongationFrom(row),
    thermalExpansion: parseOrNull(id, "thermalExpansion", row.thermalExpansion, "thermalExpansion"),
    thermalConductivity: parseOrNull(
      id,
      "thermalConductivity",
      row.thermalConductivity,
      "thermalConductivity",
    ),
    specificHeat: parseOrNull(id, "specificHeat", row.specificHeat, "specificHeat"),
    thermalReference:
      row.thermalReference === undefined
        ? DEFAULT_THERMAL_REFERENCE
        : Result.getOrElse(parseQuantity(row.thermalReference.value, "temperature"), (e) => {
            throw new Error(
              `Material table entry ${id}.thermalReference is malformed: ${e.message}`,
            )
          }).value,
    ...(fatigue === undefined ? {} : { fatigue }),
    citations: {
      E: cite(row.E),
      nu: cite(row.nu),
      density: cite(row.density),
      yield: cite(row.yield),
      ultimate: cite(row.ultimate),
      elongation: cite(row.elongation),
      thermalExpansion: cite(row.thermalExpansion),
      thermalConductivity: cite(row.thermalConductivity),
      specificHeat: cite(row.specificHeat),
      thermalReference:
        row.thermalReference === undefined
          ? { source: null, at: "Room temperature: the source quotes its values near it." }
          : cite(row.thermalReference),
    },
    fatigueCitation: row.fatigue === undefined ? null : cite(row.fatigue),
    ...(plastic === undefined ? {} : { plastic }),
    plasticCitation: row.plastic === undefined ? null : cite(row.plastic),
    notes: plastic === undefined ? row.notes : [...row.notes, TYPICAL_CURVE_NOTE],
    source: summary(row),
  }
}

/** The built-in material library, keyed by id. Values in internal units (MPa, t/mm³, 1/K, W/(m·K)). */
export const materialLibrary: Readonly<Record<MaterialId, LibraryMaterial>> = Rec.map(
  ROWS,
  (row, id) => build(id, row),
)

export const isMaterialId = (s: string): s is MaterialId => Object.hasOwn(MATERIAL_ROWS, s)

/** Lower case, with hyphens, dots and other punctuation treated as spaces: "Ti-6Al-4V" → "ti 6al 4v". */
const words = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()

/** Words a family is searched by, beyond its name: spellings and common shorthand. */
const FAMILY_WORDS: Readonly<Record<MaterialFamily, string>> = {
  Aluminium: "aluminum al alloy metal",
  Magnesium: "mg alloy metal",
  Steel: "carbon alloy metal",
  "Stainless steel": "inox ss metal",
  Titanium: "ti alloy metal",
  "Cast iron": "casting metal",
  "Copper alloy": "copper cu metal",
  "Nickel alloy": "nickel ni superalloy metal heat resistant",
  "Printed plastic": "plastic polymer 3d print additive",
}

const haystacks: Readonly<Record<MaterialId, string>> = Rec.map(materialLibrary, (m, id) => {
  const text = [id, m.name, m.family, FAMILY_WORDS[m.family], ...m.aliases].map(words).join(" ")
  // Also index each designation with its punctuation removed, so "ti64" finds "Ti64" and
  // "6061t6" finds "6061-T6".
  const joined = [m.name, ...m.aliases].map((a) => a.toLowerCase().replace(/[^a-z0-9]/g, ""))
  return ` ${text} ${joined.join(" ")} `
})

/**
 * Library materials matching a free-text query, in library order. Every word of the query must
 * start a word of the material's id, name, family or aliases: "6061", "al 7075", "stainless 316",
 * "nylon", "17-4". When some materials match every word whole, only those are returned, so
 * "pla" is PLA and not every plate and plastic. An empty query returns the whole library.
 */
export const searchMaterials = (query: string): readonly LibraryMaterial[] => {
  const terms = words(query)
    .split(" ")
    .filter((t) => t !== "")
  const matching = (whole: boolean) =>
    MATERIAL_IDS.filter((id) =>
      terms.every((t) => haystacks[id].includes(whole ? ` ${t} ` : ` ${t}`)),
    )
  const exact = matching(true)
  return (exact.length > 0 ? exact : matching(false)).map((id) => materialLibrary[id])
}
