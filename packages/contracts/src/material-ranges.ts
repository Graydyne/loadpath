import type { MaterialFamily } from "./material-row-kit"
import { unitRatio } from "./unit-table"

/*
 * What material values can be, and the unit slips that put a value outside that. One table, read
 * by the library's own tests (contracts/test/materials.test.ts), the custom-material schema's
 * refusals and study.check's warnings (docs/specs/loads-elements-results/51-input-sanity-checks.md).
 *
 * Sources: the physical limits are textbook bounds with margin (osmium and iridium about 22.6
 * g/cm³; diamond 1000 to 1200 GPa and about 17 km/s; M. F. Ashby, Materials Selection in
 * Mechanical Design, its density, modulus–density and strength–modulus charts). Poisson's ratio
 * by class: G. N. Greaves et al., Nature Materials 10 (2011) 823–837. The family ranges hold every
 * cited row of the library with room for the grades and tempers it leaves out. No value comes from
 * a commercial tool's library (docs/CLEAN-ROOM.md).
 */

export interface Range {
  readonly min: number
  readonly max: number
}

/** One family's room-temperature values, in display units (GPa, g/cm³, 1e-6/K, W/(m·K), J/(kg·K)). */
export interface FamilyRange {
  readonly E: Range
  readonly density: Range
  readonly expansion: Range
  readonly conductivity: Range
  readonly specificHeat: Range
  readonly nu: Range
}

/**
 * What each family's values can physically be. Wide enough for every grade and temper, narrow
 * enough to catch a unit slip (psi for ksi, kg/m³ for g/cm³, /°F for /K) or a value pasted into
 * the wrong row. Metals' Poisson's ratio clusters at 0.25 to 0.37 (Greaves 2011); gray cast iron
 * is the exception, near 0.21.
 */
export const FAMILY_RANGES: Readonly<Record<MaterialFamily, FamilyRange>> = {
  Aluminium: {
    E: { min: 66, max: 75 },
    density: { min: 2.6, max: 2.9 },
    expansion: { min: 20, max: 25 },
    conductivity: { min: 100, max: 240 },
    specificHeat: { min: 800, max: 1000 },
    nu: { min: 0.3, max: 0.36 },
  },
  Magnesium: {
    E: { min: 40, max: 48 },
    density: { min: 1.7, max: 1.9 },
    expansion: { min: 24, max: 29 },
    conductivity: { min: 60, max: 140 },
    specificHeat: { min: 950, max: 1100 },
    nu: { min: 0.27, max: 0.37 },
  },
  // Maraging steel is the outlier: E 183 GPa, α 8.8e-6/K, k 25 W/(m·K).
  Steel: {
    E: { min: 180, max: 215 },
    density: { min: 7.75, max: 7.95 },
    expansion: { min: 8.5, max: 14 },
    conductivity: { min: 20, max: 65 },
    specificHeat: { min: 420, max: 560 },
    nu: { min: 0.27, max: 0.33 },
  },
  "Stainless steel": {
    E: { min: 185, max: 205 },
    density: { min: 7.7, max: 8.1 },
    expansion: { min: 9.5, max: 18 },
    conductivity: { min: 12, max: 25 },
    specificHeat: { min: 420, max: 520 },
    nu: { min: 0.25, max: 0.33 },
  },
  // Unalloyed titanium conducts heat about three times as well as Ti-6Al-4V.
  Titanium: {
    E: { min: 100, max: 120 },
    density: { min: 4.4, max: 4.55 },
    expansion: { min: 8, max: 10 },
    conductivity: { min: 5, max: 25 },
    specificHeat: { min: 480, max: 600 },
    nu: { min: 0.29, max: 0.36 },
  },
  "Nickel alloy": {
    E: { min: 195, max: 215 },
    density: { min: 8.1, max: 8.6 },
    expansion: { min: 11, max: 14.5 },
    conductivity: { min: 8, max: 16 },
    specificHeat: { min: 380, max: 480 },
    nu: { min: 0.27, max: 0.33 },
  },
  "Cast iron": {
    E: { min: 60, max: 180 },
    density: { min: 6.8, max: 7.4 },
    expansion: { min: 9, max: 13 },
    conductivity: { min: 25, max: 60 },
    specificHeat: { min: 420, max: 560 },
    nu: { min: 0.2, max: 0.3 },
  },
  // Aluminium bronzes are light (7.5 g/cm³) and bronzes conduct far less than copper.
  "Copper alloy": {
    E: { min: 90, max: 135 },
    density: { min: 7.4, max: 9.0 },
    expansion: { min: 16, max: 21 },
    conductivity: { min: 30, max: 400 },
    specificHeat: { min: 360, max: 440 },
    nu: { min: 0.25, max: 0.37 },
  },
  "Printed plastic": {
    E: { min: 0.8, max: 4.5 },
    density: { min: 0.9, max: 1.5 },
    expansion: { min: 40, max: 150 },
    conductivity: { min: 0.1, max: 0.5 },
    specificHeat: { min: 1000, max: 2500 },
    nu: { min: 0.33, max: 0.45 },
  },
}

export const within = (value: number, r: Range): boolean => value >= r.min && value <= r.max

/**
 * What any metal's or plastic's specific heat can be near room temperature, in J/(kg·K). A value
 * in Btu/(lb·°F) or kJ/(kg·K) typed as J/(kg·K) lands orders of magnitude outside.
 */
export const SPECIFIC_HEAT_BOUNDS: Readonly<Record<"metal" | "plastic", Range>> = {
  metal: { min: 100, max: 1100 },
  plastic: { min: 1000, max: 2500 },
}

/** No solid is denser than about 23 g/cm³ (osmium, iridium: 22.6). In g/cm³. */
export const MAX_DENSITY_G_CM3 = 23
/** No bulk solid is stiffer than diamond, about 1000 to 1200 GPa. In GPa. */
export const MAX_MODULUS_GPA = 1200
/** No solid carries a bar wave, √(E/ρ), faster than about 18 km/s (diamond about 17). In km/s. */
export const MAX_BAR_WAVE_KM_S = 18

/** Yield over E: engineering metals and polymers yield between these strains (Ashby). */
export const YIELD_STRAIN: Range = { min: 1e-4, max: 0.1 }
/** Poisson's ratio from here up is near-incompressible: these elements lose accuracy. */
export const NEARLY_INCOMPRESSIBLE_NU = 0.49
/** Poisson's ratio below this is cork-like; 0.03 is usually 0.3 mistyped. */
export const MIN_PLAUSIBLE_NU = 0.1
/** Softer than rubber. In MPa. */
export const MIN_MODULUS_MPA = 1

/** The quantities a slip factor is tried on. */
export type SlipQuantity = "stress" | "density" | "length" | "acceleration" | "force"

/** A unit slip: multiply the value as typed by `factor` to get what was meant. */
export interface Slip {
  readonly factor: number
  /** The slip in words: "MPa typed for GPa". */
  readonly means: string
}

const KSI = unitRatio("pressure", "ksi", "MPa")
const LB_IN3 = unitRatio("density", "lb/in^3", "g/cm^3")
const GPA = unitRatio("pressure", "GPa", "MPa")
const KPA = unitRatio("pressure", "kPa", "MPa")
const PA = unitRatio("pressure", "Pa", "MPa")
const KG_M3 = unitRatio("density", "kg/m^3", "g/cm^3")
const M = unitRatio("length", "m", "mm")
const INCH = unitRatio("length", "in", "mm")
const CM = unitRatio("length", "cm", "mm")
const M_S2 = unitRatio("acceleration", "m/s^2", "mm/s^2")
const KN = unitRatio("force", "kN", "N")

/** The slips tried on each quantity (spec 51 §3), most common first. */
export const SLIPS: Readonly<Record<SlipQuantity, readonly Slip[]>> = {
  stress: [
    { factor: GPA, means: "MPa typed for GPa" },
    { factor: KPA, means: "GPa typed for MPa, or MPa for kPa" },
    { factor: KSI, means: "ksi typed as MPa" },
    { factor: 1 / KSI, means: "MPa typed as ksi" },
    { factor: PA, means: "Pa typed as MPa" },
  ],
  density: [
    { factor: 1 / KG_M3, means: "kg/m³ typed for g/cm³" },
    { factor: KG_M3, means: "g/cm³ typed for kg/m³" },
    { factor: LB_IN3, means: "lb/in³ typed as g/cm³" },
  ],
  length: [
    { factor: M, means: "m read as mm" },
    { factor: 1 / M, means: "mm read as m" },
    { factor: INCH, means: "in read as mm" },
    { factor: 1 / INCH, means: "mm read as in" },
    { factor: CM, means: "cm read as mm" },
    { factor: 1 / CM, means: "mm read as cm" },
  ],
  acceleration: [
    { factor: M_S2, means: "mm/s² typed for m/s²" },
    { factor: 1 / M_S2, means: "m/s² typed for mm/s²" },
  ],
  force: [
    { factor: KN, means: "N typed for kN" },
    { factor: 1 / KN, means: "kN typed for N" },
  ],
}

/** Which slips bring a value into range: none, exactly one (a fix is safe), or several. */
export type SlipFit =
  | { readonly kind: "none" }
  | { readonly kind: "one"; readonly slip: Slip }
  | { readonly kind: "several"; readonly slips: readonly [Slip, Slip, ...Slip[]] }

/**
 * The slips of `quantity` that bring `value` into `range` (or make `fits` true): exactly one is a
 * fix to offer; several are named and left to the person, since guessing would be worse.
 */
export const slipFactor = (
  value: number,
  range: Range | ((corrected: number) => boolean),
  quantity: SlipQuantity,
): SlipFit => {
  const fits = typeof range === "function" ? range : (v: number) => within(v, range)
  const fitting = SLIPS[quantity].filter((s) => fits(value * s.factor))
  const [first, second, ...rest] = fitting
  if (first === undefined) return { kind: "none" }
  if (second === undefined) return { kind: "one", slip: first }
  return { kind: "several", slips: [first, second, ...rest] }
}
