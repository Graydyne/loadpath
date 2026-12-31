import type { MaterialSourceId } from "./material-sources"

/*
 * The vocabulary of the material library's rows: types and cite helpers shared by every
 * family's table. The material library as cited source data. Each value is written in the units its source
 * uses ("35 ksi", "0.098 lb/in^3") and parsed into internal units by materials.ts, so a value
 * can be checked against its source by eye. A value cannot be written without its citation:
 * the row types require one for every property.
 */

/** "minimum": a specified or statistical design minimum. "typical": an average. */
export type StrengthBasis = "minimum" | "typical"

/** The families the picker groups by, in the order it shows them. */
export const MATERIAL_FAMILIES = [
  "Aluminium",
  "Magnesium",
  "Titanium",
  "Steel",
  "Stainless steel",
  "Nickel alloy",
  "Cast iron",
  "Copper alloy",
  "Printed plastic",
] as const

export type MaterialFamily = (typeof MATERIAL_FAMILIES)[number]

/** Where in a source a value sits: table or figure, page, and the column the value was taken from. */
export interface Ref {
  readonly source: MaterialSourceId
  readonly at: string
}

export interface Cited {
  /** A quantity with its unit, as the source states it. */
  readonly value: string
  readonly ref: Ref
}

interface CitedRatio {
  readonly value: number
  readonly ref: Ref
}

interface CitedStrength extends Cited {
  readonly basis: StrengthBasis
}

/**
 * Elongation at break in percent, as the source states it. MIL-HDBK-5J's room-temperature tables
 * give the procurement specification's minimum (section 1.4.1.1); where a row's thickness range
 * spans several steps, the thinnest step's (lowest) value is taken.
 */
interface CitedElongation {
  readonly percent: number
  readonly basis: StrengthBasis
  readonly ref: Ref
}

/**
 * A value the library does not have: no yield point (gray cast iron), or no public source found
 * yet. The reference says which.
 */
export interface Missing {
  readonly value: null
  readonly why: string
}

/**
 * What the data behind a handbook fit cover, read off its figure in MIL-HDBK-5J: the cycles its
 * best-fit curves are drawn over (the handbook draws them only over the data), rounded inward to
 * a figure a person can read on the log axis.
 */
interface FitData {
  readonly cycles: { readonly from: number; readonly to: number }
}

interface FatigueRowBase {
  /** The cycles the fit's data cover; no life is read outside them. */
  readonly data: FitData
  readonly a: number
  readonly b: number
  /** The fit's threshold stress, in `unit`. */
  readonly c: number
  /** The stress unit the source fitted the curve in. */
  readonly unit: "ksi" | "MPa"
  readonly conditions: string
  readonly ref: Ref
}

type FatigueRow =
  | (FatigueRowBase & {
      readonly kind: "equivalent-stress"
      readonly m: number
      /** The stress ratios R tested (the figure's legend): the fit says nothing outside them. */
      readonly ratios: { readonly min: number; readonly max: number }
    })
  | (FatigueRowBase & { readonly kind: "fully-reversed" })

/**
 * A MIL-HDBK-5J typical room-temperature stress-strain curve, as the Ramberg–Osgood relation its
 * figure prints: e = f/E + 0.002 (f/TYS)^n (section 1.3.9). The handbook's typical curves use the
 * product's average yield, not a design minimum (section 9.8.4.1); materials.ts turns it into the
 * true stress-strain points the plastic model reads.
 */
interface RambergOsgoodRow {
  /** The Ramberg–Osgood exponent the figure (or its table) prints for this curve. */
  readonly n: number
  /** The 0.2% offset yield the typical curve is drawn to, in the source's unit. */
  readonly yield: string
  /** "printed": the figure or table states it; "read": read at the 0.2% offset of the drawn curve. */
  readonly yieldFrom: "printed" | "read"
  /** The engineering plastic strain at the end of the drawn curve, rounded down: nothing past it. */
  readonly upTo: number
  /** Which curve of the figure: direction, product and thickness. */
  readonly curve: string
  readonly ref: Ref
}

export interface MaterialRow {
  readonly name: string
  readonly family: MaterialFamily
  /** Other names people search by: designations, tempers, common names. */
  readonly aliases: readonly string[]
  readonly printed: boolean
  readonly E: Cited
  readonly nu: CitedRatio
  readonly density: Cited
  readonly yield: CitedStrength | Missing
  readonly ultimate: CitedStrength
  /** Elongation at break: what the default plastic-strain limit is set from (half of it). */
  readonly elongation: CitedElongation | Missing
  readonly thermalExpansion: Cited | Missing
  readonly thermalConductivity: Cited | Missing
  /** Specific heat near room temperature (MA-5), what a transient heat solve needs. */
  readonly specificHeat: Cited | Missing
  /**
   * The temperature the thermal values are quoted at, and the one a mean expansion coefficient is
   * measured from (MIL-HDBK-5J plots α as the mean from 70 °F). Absent: room temperature, 20 °C.
   */
  readonly thermalReference?: Cited
  readonly fatigue?: FatigueRow
  /** A typical stress-strain curve past yield, where MIL-HDBK-5J draws one for this material. */
  readonly plastic?: RambergOsgoodRow
  /** Caveats an engineer should read before trusting the values: direction, basis, conflicts. */
  readonly notes: readonly string[]
}

export const h5j = (at: string): Ref => ({ source: "mil-hdbk-5j", at })
export const shigley = (at: string): Ref => ({
  source: "shigley-10",
  at: `${at} (page not checked)`,
})
export const dis = (at: string): Ref => ({ source: "ductile-iron-data", at })
export const cda = (alloy: string, at: string): Ref => ({
  source: "copper-org",
  at: `${alloy}, ${at}`,
})

/** One row of the Mechanical Properties table on a CDA alloy page, in ksi and percent. */
interface CdaTensileRow {
  /** The row's product, temper and section size, and its basis when it is a standard's minimum. */
  readonly row: string
  readonly basis: StrengthBasis
  readonly ultimate: number
  readonly yield: number
  readonly yieldAt: "0.5% extension" | "0.2% offset"
  readonly elongation: number
}

/**
 * A copper alloy's yield, ultimate and elongation, cited together: the pages list several sizes
 * per temper, and values from two of them describe no real product.
 */
export const cdaTensile = (alloy: string, r: CdaTensileRow) => {
  const at = `Mechanical Properties, ${r.row}`
  return {
    yield: {
      value: `${r.yield} ksi`,
      basis: r.basis,
      ref: cda(alloy, `${at}, YS at ${r.yieldAt}`),
    },
    ultimate: { value: `${r.ultimate} ksi`, basis: r.basis, ref: cda(alloy, at) },
    elongation: { percent: r.elongation, basis: r.basis, ref: cda(alloy, `${at}, elongation`) },
  }
}

export const legacy = (at: string): Ref => ({ source: "filament-datasheets", at })

/** No public primary source found yet for this value. */
export const unsourced = (what: string): Missing => ({
  value: null,
  why: `No public primary source found for ${what}; left out rather than guessed.`,
})

export const A_BASIS =
  "Strengths are MIL-HDBK-5J design allowables: A-basis (99% of material exceeds them, 95% confidence) or S-basis (the specification minimum)."

// MIL-HDBK-5J thermal figures plot α as the mean from 70 °F; values here are read off the
// curve at 70 °F (room temperature), so they carry the reading precision of a printed graph.
export const READ_OFF = "read from the curve at 70 °F"

/** The thermal reference of a row whose α comes from a MIL-HDBK-5J figure: its mean from 70 °F. */
export const from70F = (figure: string): Cited => ({
  value: "70 °F",
  ref: h5j(`${figure}, α plotted as the mean from 70 °F`),
})

/** A value read off a MIL-HDBK-5J figure at its lowest plotted temperature, when that is above 70 °F. */
export const readAt = (temperature: string) =>
  `read from the curve at ${temperature}, the lowest temperature plotted`

/** A value a MIL-HDBK-5J table does not give, with the reason in the handbook's words. */
export const notInHandbook = (why: string): Missing => ({
  value: null,
  why: `MIL-HDBK-5J ${why}; left out rather than borrowed from another alloy.`,
})

export const G2_BASIS =
  "Strengths are MIL-HDBK-5J design values for the stated heat-treat level; the handbook gives them no statistical or specification basis (Table 2.3.1.0(g2), footnote d), and they hold only where that strength is confirmed by testing."

export const ASTM_BASIS = "Strengths are the specification's minimums."

export const CASTING_NOTE =
  "Castings vary: these minimums hold where the drawing calls for test specimens cut from the casting."

/** Magnesium yields far lower in compression than in tension; the note gives the handbook's Fcy. */
export const magnesiumCompression = (fcy: string) =>
  `Magnesium yields at a lower stress in compression (${fcy}, MIL-HDBK-5J Fcy) than in tension; check compressive regions against it.`
