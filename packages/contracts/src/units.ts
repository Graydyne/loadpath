import { Brand, Result, Struct } from "effect"
import { type LoadpathError, loadpathError } from "./errors"
import { formatDataNumber, formatNumber } from "./format"
import { type Expression, parseExpression } from "./quantity-expression"

/*
 * Internal unit system: mm, N, MPa, tonne, s. It is consistent, so CalculiX needs no scale
 * factors: 1 t · 1 mm/s² = 1 N and 1 N/mm² = 1 MPa. Every quantity crosses into the system as
 * a string with its unit and leaves this module as a branded number in internal units.
 */

export type Millimetres = number & Brand.Brand<"Millimetres">
export type SquareMillimetres = number & Brand.Brand<"SquareMillimetres">
export type Newtons = number & Brand.Brand<"Newtons">
export type Megapascals = number & Brand.Brand<"Megapascals">
/** Acceleration in mm/s². Standard gravity is 9806.65. */
export type MillimetresPerSecondSquared = number & Brand.Brand<"MillimetresPerSecondSquared">
/** Density in tonne/mm³. Aluminium is about 2.7e-9. */
export type TonnesPerCubicMillimetre = number & Brand.Brand<"TonnesPerCubicMillimetre">
/** Mass in tonnes. 5 kg is 0.005. Mass is not a force: use {@link parseForceOrMass} to convert. */
export type Tonnes = number & Brand.Brand<"Tonnes">
/** Frequency in Hz (cycles per second). */
export type Hertz = number & Brand.Brand<"Hertz">
/** Temperature in °C. Kelvin and Fahrenheit are converted with their offsets at the boundary. */
export type Celsius = number & Brand.Brand<"Celsius">
/** Film (convection) coefficient in mW/(mm²·K); 1 W/(m²·K) is 0.001. */
export type FilmCoefficient = number & Brand.Brand<"FilmCoefficient">
/** Heat flux in mW/mm²; 1 W/m² is 0.001. */
export type MilliwattsPerSquareMillimetre = number & Brand.Brand<"MilliwattsPerSquareMillimetre">
/** Power in mW (N·mm/s); 1 W is 1000. */
export type Milliwatts = number & Brand.Brand<"Milliwatts">
/** Specific heat in mJ/(t·K); 1 J/(kg·K) is 1e6. */
export type SpecificHeat = number & Brand.Brand<"SpecificHeat">
/** Angular velocity in rad/s. */
export type RadiansPerSecond = number & Brand.Brand<"RadiansPerSecond">
/** Linear coefficient of thermal expansion in 1/K. Aluminium is about 23e-6. */
export type PerKelvin = number & Brand.Brand<"PerKelvin">
/**
 * Thermal conductivity in W/(m·K). In the mm-N-t-s system this is N/(s·K), the consistent unit
 * CalculiX takes, so the number needs no scale factor. Aluminium is about 150.
 */
export type WattsPerMetreKelvin = number & Brand.Brand<"WattsPerMetreKelvin">
/** Moment (torque) in N·mm; 1 N·m is 1000. */
export type NewtonMillimetres = number & Brand.Brand<"NewtonMillimetres">
/** Angle in radians. */
export type Radians = number & Brand.Brand<"Radians">
/** Foundation (Winkler) modulus in N/mm³: pressure per unit of settlement. */
export type NewtonsPerCubicMillimetre = number & Brand.Brand<"NewtonsPerCubicMillimetre">
/** Spring stiffness in N/mm. */
export type NewtonsPerMillimetre = number & Brand.Brand<"NewtonsPerMillimetre">
/** Rotational stiffness in N·mm/rad. */
export type NewtonMillimetresPerRadian = number & Brand.Brand<"NewtonMillimetresPerRadian">
/** Time in seconds. */
export type Seconds = number & Brand.Brand<"Seconds">
/** Speed in mm/s. */
export type MillimetresPerSecond = number & Brand.Brand<"MillimetresPerSecond">

export interface InternalUnits {
  readonly length: Millimetres
  readonly area: SquareMillimetres
  readonly force: Newtons
  readonly pressure: Megapascals
  readonly acceleration: MillimetresPerSecondSquared
  readonly density: TonnesPerCubicMillimetre
  readonly mass: Tonnes
  readonly thermalExpansion: PerKelvin
  readonly thermalConductivity: WattsPerMetreKelvin
  readonly frequency: Hertz
  readonly temperature: Celsius
  readonly filmCoefficient: FilmCoefficient
  readonly heatFlux: MilliwattsPerSquareMillimetre
  readonly power: Milliwatts
  readonly specificHeat: SpecificHeat
  readonly angularVelocity: RadiansPerSecond
  readonly moment: NewtonMillimetres
  readonly angle: Radians
  readonly foundationModulus: NewtonsPerCubicMillimetre
  readonly stiffness: NewtonsPerMillimetre
  readonly rotationalStiffness: NewtonMillimetresPerRadian
  readonly time: Seconds
  readonly velocity: MillimetresPerSecond
}

export type Dimension = keyof InternalUnits

/**
 * Brand a number already in a dimension's internal unit. The one maker of each unit brand: a
 * parser, a conversion or a constant says which dimension its number is in.
 */
const IN_UNITS: { readonly [D in Dimension]: (value: number) => InternalUnits[D] } = {
  length: Brand.nominal(),
  area: Brand.nominal(),
  force: Brand.nominal(),
  pressure: Brand.nominal(),
  acceleration: Brand.nominal(),
  density: Brand.nominal(),
  mass: Brand.nominal(),
  thermalExpansion: Brand.nominal(),
  thermalConductivity: Brand.nominal(),
  frequency: Brand.nominal(),
  temperature: Brand.nominal(),
  filmCoefficient: Brand.nominal(),
  heatFlux: Brand.nominal(),
  power: Brand.nominal(),
  specificHeat: Brand.nominal(),
  angularVelocity: Brand.nominal(),
  moment: Brand.nominal(),
  angle: Brand.nominal(),
  foundationModulus: Brand.nominal(),
  stiffness: Brand.nominal(),
  rotationalStiffness: Brand.nominal(),
  time: Brand.nominal(),
  velocity: Brand.nominal(),
}

/** A number in `dimension`'s internal unit (mm, N, MPa, t, ...), branded as that unit. */
export const inUnits = <D extends Dimension>(dimension: D, value: number): InternalUnits[D] =>
  IN_UNITS[dimension](value)

/** A parsed quantity: the internal value plus the text the author wrote, kept for display and files. */
export interface Quantity<D extends Dimension> {
  readonly value: InternalUnits[D]
  readonly text: string
}

/** A force that may have been written as a mass ("5 kg" under standard gravity). */
export interface ForceQuantity extends Quantity<"force"> {
  /** The mass the author wrote, or null when they wrote a force. */
  readonly mass: Tonnes | null
}

/**
 * A closed or half-open interval for queries: "8 mm ± 0.5 mm", "<10 mm", ">= 50 mm^2", "8 mm".
 * A bound of null means unbounded on that side.
 */
export interface QuantityRange<D extends Dimension> {
  readonly min: InternalUnits[D] | null
  readonly max: InternalUnits[D] | null
  /** True for strict comparisons: "> 5 mm" excludes 5 mm itself. */
  readonly exclusive: boolean
  readonly text: string
}

/** One pound-force in N, one inch and one foot in mm: the imperial units below derive from them. */
const LBF = 4.4482216152605
const INCH = 25.4
const FOOT = 304.8
const DEGREE = Math.PI / 180

/** Standard gravity, mm/s². */
export const STANDARD_GRAVITY = inUnits("acceleration", 9806.65)

interface DimensionInfo {
  readonly noun: string
  readonly example: string
  readonly internal: string
  readonly units: Readonly<Record<string, number>>
  /**
   * Added after scaling, for units whose zero differs from the internal unit's (only
   * temperature: K and °F). Absent means 0.
   */
  readonly offsets?: Readonly<Record<string, number>>
}

const DIMENSIONS: Readonly<Record<Dimension, DimensionInfo>> = {
  length: {
    noun: "a length",
    example: "2 mm",
    internal: "mm",
    units: { mm: 1, cm: 10, m: 1000, um: 1e-3, in: 25.4, inch: 25.4, ft: 304.8 },
  },
  area: {
    noun: "an area",
    example: "50 mm^2",
    internal: "mm^2",
    units: { "mm^2": 1, "cm^2": 100, "m^2": 1e6, "in^2": 645.16 },
  },
  force: {
    noun: "a force",
    example: "500 N",
    internal: "N",
    units: {
      N: 1,
      mN: 1e-3,
      kN: 1e3,
      MN: 1e6,
      lbf: 4.4482216152605,
      kip: 4448.2216152605,
      kgf: 9.80665,
    },
  },
  pressure: {
    noun: "a pressure or stress",
    example: "2 MPa",
    internal: "MPa",
    units: {
      Pa: 1e-6,
      kPa: 1e-3,
      MPa: 1,
      GPa: 1e3,
      "N/mm^2": 1,
      "N/m^2": 1e-6,
      bar: 0.1,
      psi: 0.006894757293168361,
      ksi: 6.894757293168361,
      Msi: 6894.757293168361,
    },
  },
  acceleration: {
    noun: "an acceleration",
    example: "9.81 m/s^2",
    internal: "mm/s^2",
    units: { "mm/s^2": 1, "m/s^2": 1000, "ft/s^2": 304.8, "in/s^2": 25.4, g: 9806.65 },
  },
  density: {
    noun: "a density",
    example: "2.7 g/cm^3",
    internal: "t/mm^3",
    units: {
      "t/mm^3": 1,
      "g/cm^3": 1e-9,
      "g/mm^3": 1e-6,
      "kg/m^3": 1e-12,
      "lb/in^3": 2.767990471e-8,
    },
  },
  mass: {
    noun: "a mass",
    example: "5 kg",
    internal: "t",
    units: { t: 1, kg: 1e-3, g: 1e-6, lb: 4.5359237e-4 },
  },
  thermalExpansion: {
    noun: "a thermal expansion coefficient",
    example: "23e-6 /K",
    internal: "1/K",
    units: {
      "/K": 1,
      "1/K": 1,
      "/C": 1,
      "1/C": 1,
      "/F": 1.8,
      "1/F": 1.8,
      "in/in/F": 1.8,
      "ppm/K": 1e-6,
      "ppm/C": 1e-6,
      "ppm/F": 1.8e-6,
      "um/m/K": 1e-6,
    },
  },
  thermalConductivity: {
    noun: "a thermal conductivity",
    example: "150 W/(m*K)",
    internal: "W/(m*K)",
    units: {
      "W/(m*K)": 1,
      "W/(m·K)": 1,
      "W/(mK)": 1,
      "W/m/K": 1,
      "W/mK": 1,
      "Btu/(hr*ft*F)": 1.730734666,
      "Btu/hr/ft/F": 1.730734666,
    },
  },
  frequency: {
    noun: "a frequency",
    example: "100 Hz",
    internal: "Hz",
    units: { Hz: 1, kHz: 1e3, MHz: 1e6, rpm: 1 / 60 },
  },
  temperature: {
    noun: "a temperature",
    example: "20 °C",
    internal: "°C",
    units: { "°C": 1, degC: 1, K: 1, "°F": 5 / 9, degF: 5 / 9 },
    offsets: { K: -273.15, "°F": -160 / 9, degF: -160 / 9 },
  },
  filmCoefficient: {
    noun: "a film coefficient",
    example: "25 W/(m^2*K)",
    internal: "mW/(mm^2*K)",
    units: {
      "mW/(mm^2*K)": 1,
      "W/(m^2*K)": 1e-3,
      "W/(m^2·K)": 1e-3,
      "W/(m^2K)": 1e-3,
      "W/m^2/K": 1e-3,
    },
  },
  heatFlux: {
    noun: "a heat flux",
    example: "500 W/m^2",
    internal: "mW/mm^2",
    units: { "W/m^2": 1e-3, "kW/m^2": 1, "W/mm^2": 1e3, "mW/mm^2": 1 },
  },
  power: {
    noun: "a power",
    example: "10 W",
    internal: "mW",
    units: { W: 1e3, mW: 1, kW: 1e6 },
  },
  specificHeat: {
    noun: "a specific heat",
    example: "900 J/(kg*K)",
    internal: "mJ/(t*K)",
    units: {
      "mJ/(t*K)": 1,
      "J/(kg*K)": 1e6,
      "J/(kg·K)": 1e6,
      "J/(kgK)": 1e6,
      "J/kg/K": 1e6,
      "kJ/(kg*K)": 1e9,
      // International Table Btu: 1 Btu/(lb·°F) = 4186.8 J/(kg·K) exactly.
      "Btu/(lb*F)": 4.1868e9,
      "Btu/lb/F": 4.1868e9,
    },
  },
  angularVelocity: {
    noun: "an angular velocity",
    example: "3000 rpm",
    internal: "rad/s",
    units: { "rad/s": 1, rpm: (2 * Math.PI) / 60, "deg/s": Math.PI / 180 },
  },
  moment: {
    noun: "a moment",
    example: "35 N*m",
    internal: "N*mm",
    units: {
      "N*mm": 1,
      Nmm: 1,
      "N.mm": 1,
      "N*m": 1e3,
      Nm: 1e3,
      "N.m": 1e3,
      "kN*m": 1e6,
      kNm: 1e6,
      "kN.m": 1e6,
      "lbf*in": LBF * INCH,
      "lbf.in": LBF * INCH,
      "in*lbf": LBF * INCH,
      "in.lbf": LBF * INCH,
      inlbf: LBF * INCH,
      lbfin: LBF * INCH,
      "lbf*ft": LBF * FOOT,
      "lbf.ft": LBF * FOOT,
      "ft*lbf": LBF * FOOT,
      "ft.lbf": LBF * FOOT,
      ftlbf: LBF * FOOT,
      lbfft: LBF * FOOT,
    },
  },
  angle: {
    noun: "an angle",
    example: "0.5 deg",
    internal: "rad",
    units: { rad: 1, deg: DEGREE, "°": DEGREE },
  },
  foundationModulus: {
    noun: "a foundation modulus",
    example: "1.6 N/mm^3",
    internal: "N/mm^3",
    units: {
      "N/mm^3": 1,
      "MPa/mm": 1,
      "N/cm^3": 1e-3,
      "lbf/in^3": LBF / INCH ** 3,
      pci: LBF / INCH ** 3,
    },
  },
  stiffness: {
    noun: "a stiffness",
    example: "2000 N/mm",
    internal: "N/mm",
    units: { "N/mm": 1, "kN/mm": 1e3, "N/m": 1e-3, "kN/m": 1, "lbf/in": LBF / INCH },
  },
  rotationalStiffness: {
    noun: "a rotational stiffness",
    example: "500 N*m/rad",
    internal: "N*mm/rad",
    units: {
      "N*mm/rad": 1,
      "N*m/rad": 1e3,
      "N*m/deg": 1e3 / DEGREE,
      "lbf*in/rad": LBF * INCH,
    },
  },
  time: {
    noun: "a duration",
    example: "600 s",
    internal: "s",
    units: { s: 1, min: 60, h: 3600 },
  },
  velocity: {
    noun: "a speed",
    example: "2 m/s",
    internal: "mm/s",
    units: { "mm/s": 1, "m/s": 1e3, "km/h": 1e6 / 3600, "ft/min": FOOT / 60 },
  },
}

const DIMENSION_ORDER: readonly Dimension[] = [
  "force",
  "length",
  "pressure",
  "acceleration",
  "density",
  "mass",
  "area",
  "thermalExpansion",
  "thermalConductivity",
  "frequency",
  "temperature",
  "filmCoefficient",
  "heatFlux",
  "power",
  "specificHeat",
  "angularVelocity",
  "moment",
  "angle",
  "foundationModulus",
  "stiffness",
  "rotationalStiffness",
  "time",
  "velocity",
]

export const dimensionNoun = (dimension: Dimension): string => DIMENSIONS[dimension].noun
export const dimensionExample = (dimension: Dimension): string => DIMENSIONS[dimension].example
export const unitsOf = (dimension: Dimension): readonly string[] =>
  Object.keys(DIMENSIONS[dimension].units)

const NUMBER = String.raw`[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?`
const QUANTITY_RE = new RegExp(String.raw`^(${NUMBER})\s*(.*)$`)

const normaliseUnit = (unit: string): string =>
  unit
    .trim()
    .replaceAll("²", "^2")
    .replaceAll("³", "^3")
    .replaceAll("·", "*")
    .replaceAll("µ", "u")
    .replaceAll("μ", "u")
    .replace(/\s+/g, "")
    .replace(/\*\*/g, "^")
    .replace(/([a-zA-Z])([23])$/, "$1^$2")

const lookupUnit = (dimension: Dimension, unit: string): number | undefined => {
  const units = DIMENSIONS[dimension].units
  const exact = units[unit]
  if (exact !== undefined) return exact
  const folded = Object.keys(units).filter((u) => u.toLowerCase() === unit.toLowerCase())
  return folded.length === 1 && folded[0] !== undefined ? units[folded[0]] : undefined
}

/** The offset a unit adds after scaling (K and °F against °C); 0 for every other unit. */
const lookupOffset = (dimension: Dimension, unit: string): number => {
  const offsets = DIMENSIONS[dimension].offsets
  if (offsets === undefined) return 0
  const key = Object.keys(DIMENSIONS[dimension].units).find(
    (u) => u === unit || u.toLowerCase() === unit.toLowerCase(),
  )
  return key === undefined ? 0 : (offsets[key] ?? 0)
}

const dimensionOfUnit = (unit: string): Dimension | undefined =>
  DIMENSION_ORDER.find((d) => lookupUnit(d, unit) !== undefined)

/**
 * Units written out in words, by their symbol. They stay refused (a unit has one spelling), but
 * the error writes the value the accepted way: "500 newtons" gets "500 N".
 */
const SPELLED_UNITS: Readonly<Record<string, string>> = {
  newton: "N",
  millinewton: "mN",
  kilonewton: "kN",
  meganewton: "MN",
  pascal: "Pa",
  kilopascal: "kPa",
  megapascal: "MPa",
  gigapascal: "GPa",
  millimeter: "mm",
  millimetre: "mm",
  centimeter: "cm",
  centimetre: "cm",
  meter: "m",
  metre: "m",
  micron: "um",
  micrometer: "um",
  micrometre: "um",
  inch: "in",
  inche: "in",
  foot: "ft",
  feet: "ft",
  kilogram: "kg",
  kilo: "kg",
  gram: "g",
  tonne: "t",
  pound: "lb",
  lb: "lb",
  kip: "kip",
}

/** "newtons" in a force: "N"; undefined when the word is not a unit's name in `accepted`. */
const spelledUnit = (unit: string, accepted: readonly Dimension[]): string | undefined => {
  const word = unit.trim().toLowerCase().replace(/s$/, "")
  const symbol = SPELLED_UNITS[word]
  return symbol !== undefined && accepted.some((d) => lookupUnit(d, symbol) !== undefined)
    ? symbol
    : undefined
}

const unitList = (dimensions: readonly Dimension[]): string =>
  dimensions.flatMap((d) => unitsOf(d)).join(", ")

const expectedNoun = (dimensions: readonly Dimension[]): string =>
  dimensions.map((d) => DIMENSIONS[d].noun).join(" or ")

interface Parsed {
  readonly value: number
  readonly dimension: Dimension
  /**
   * The quantity as a command keeps it: the text as written, or for arithmetic ("2 kN + 300 N")
   * the result in the first unit written ("2.3 kN"), so history and files read the value.
   */
  readonly text: string
}

/** Units of quantities Loadpath does not take anywhere, named so a slip can be called by name. */
const OTHER_QUANTITIES: Readonly<Record<string, string>> = Object.fromEntries(
  ["J", "kJ", "mJ"].map((u) => [u.toLowerCase(), "an energy"]),
)

/**
 * Why a quantity was refused, as data. Agents get it phrased by `quantityError` (with every
 * accepted unit); a UI phrases it in one short line.
 */
export type QuantityProblem =
  | { readonly kind: "not-a-quantity"; readonly expected: Dimension }
  | { readonly kind: "not-finite"; readonly expected: Dimension }
  | { readonly kind: "no-unit"; readonly number: string; readonly expected: Dimension }
  | {
      readonly kind: "unknown-unit"
      readonly number: string
      readonly unit: string
      readonly expected: Dimension
      /** The arithmetic this term sits in ("2 kN + 3 mm"); absent for a plain quantity. */
      readonly within?: string
    }
  | {
      readonly kind: "wrong-quantity"
      readonly number: string
      readonly unit: string
      readonly expected: Dimension
      /** Another dimension Loadpath knows, or the noun of one it doesn't ("a moment"). */
      readonly actual: Dimension | { readonly noun: string }
      /** The arithmetic this term sits in ("2 kN + 3 mm"); absent for a plain quantity. */
      readonly within?: string
    }
  | { readonly kind: "not-positive"; readonly expected: Dimension }
  | { readonly kind: "zero"; readonly expected: Dimension }
  /** Arithmetic that does not parse: `detail` says where, in one sentence. */
  | { readonly kind: "syntax"; readonly detail: string; readonly expected: Dimension }
  | { readonly kind: "divide-by-zero"; readonly expected: Dimension }
  /** A bare number added to a quantity ("500 + 20 N"): which unit it has is a guess. */
  | { readonly kind: "bare-in-sum"; readonly expected: Dimension }
  /** Two quantities multiplied, or a number divided by one: the result is another quantity. */
  | { readonly kind: "unit-product"; readonly expected: Dimension }

const lowerFirst = (s: string): string => `${s.charAt(0).toLowerCase()}${s.slice(1)}`

/** A refused term as the error names it: the whole input, or the term within the arithmetic. */
const termWords = (
  input: string,
  p: { readonly number: string; readonly unit: string; readonly within?: string },
): string => (p.within === undefined ? `"${input}"` : `"${p.number} ${p.unit}" in "${p.within}"`)

/** The agent's error for a refused quantity: what is wrong, and a fix listing every accepted unit. */
const quantityError = (
  input: string,
  problem: QuantityProblem,
  accepted: readonly [Dimension, ...Dimension[]],
): LoadpathError => {
  const example = DIMENSIONS[accepted[0]].example
  const noun = expectedNoun(accepted)
  const text = input.trim()
  switch (problem.kind) {
    case "not-a-quantity":
      return loadpathError(
        "QuantityInvalid",
        `"${input}" is not a quantity; expected ${noun} such as "${example}".`,
        `Write a number followed by a unit, e.g. "${example}". Accepted units: ${unitList(accepted)}.`,
      )
    case "no-unit":
      return loadpathError(
        "UnitMissing",
        `"${input}" has no unit; Loadpath never guesses units.`,
        `Write ${noun} with its unit, e.g. "${text} ${DIMENSIONS[accepted[0]].internal}". Accepted units: ${unitList(accepted)}.`,
      )
    case "not-finite":
      return loadpathError(
        "QuantityInvalid",
        `"${input}" is not a finite number.`,
        `Write a finite number, e.g. "${example}".`,
      )
    case "wrong-quantity": {
      const actual =
        typeof problem.actual === "string" ? DIMENSIONS[problem.actual].noun : problem.actual.noun
      return loadpathError(
        "UnitWrongDimension",
        `${termWords(input, problem)} is ${actual}, but ${noun} is expected here.`,
        `Use ${noun} unit, e.g. "${example}". Accepted units: ${unitList(accepted)}.`,
        typeof problem.actual === "string"
          ? { expected: accepted, actual: problem.actual }
          : { expected: accepted },
      )
    }
    case "unknown-unit": {
      const symbol = problem.within === undefined ? spelledUnit(problem.unit, accepted) : undefined
      return loadpathError(
        "UnitUnknown",
        `Unknown unit "${problem.unit}" in "${input}"; expected ${noun}.`,
        `${symbol === undefined ? "" : `Write "${problem.number} ${symbol}". `}Use one of: ${unitList(accepted)}. Example: "${example}".`,
      )
    }
    case "syntax":
      return loadpathError(
        "QuantityInvalid",
        `"${input}" is not a quantity or a sum of quantities: ${lowerFirst(problem.detail)}`,
        `Write a number and a unit, or arithmetic with + - * / and brackets, e.g. "${example}" or "2 * ${example}".`,
      )
    case "divide-by-zero":
      return loadpathError(
        "QuantityInvalid",
        `"${input}" divides by zero.`,
        `Divide by a number other than zero, e.g. "${example} / 4".`,
      )
    case "bare-in-sum":
      return loadpathError(
        "UnitMissing",
        `"${input}" adds a number without a unit; Loadpath never guesses units.`,
        `Give every number that is added or subtracted its unit, e.g. "${example} + ${example}".`,
      )
    case "unit-product":
      return loadpathError(
        "QuantityInvalid",
        `"${input}" multiplies or divides by a quantity, which gives something other than ${noun}.`,
        `Multiply or divide only by plain numbers, e.g. "${example} / 4" or "3 * ${example}".`,
      )
    case "not-positive": {
      const d = problem.expected
      const hint =
        d === "force" || d === "acceleration" || d === "moment"
          ? ' Give the magnitude here and set the sense with `direction` (e.g. "-Z").'
          : ""
      return loadpathError(
        "QuantityOutOfRange",
        `"${input}" must be greater than zero.`,
        `Write a positive value such as "${DIMENSIONS[d].example}".${hint}`,
      )
    }
    case "zero":
      return loadpathError(
        "QuantityOutOfRange",
        `"${input}" is zero, which would have no effect.`,
        `Write a non-zero value such as "${DIMENSIONS[problem.expected].example}", or remove the item.`,
      )
  }
}

/**
 * Parse "<number> <unit>" where the unit belongs to one of `accepted`. Returns the value in
 * internal units and which dimension matched, or why not as a QuantityProblem.
 */
const parsePlain = (
  input: string,
  accepted: readonly [Dimension, ...Dimension[]],
): Result.Result<Parsed, QuantityProblem> => {
  const text = input.trim()
  const expected = accepted[0]
  const match = QUANTITY_RE.exec(text)
  if (text === "" || match === null) return Result.fail({ kind: "not-a-quantity", expected })
  const number = match[1] ?? ""
  const value = Number(number)
  const rawUnit = (match[2] ?? "").trim()
  if (rawUnit === "") return Result.fail({ kind: "no-unit", number, expected })
  if (!Number.isFinite(value)) return Result.fail({ kind: "not-finite", expected })
  const unit = normaliseUnit(rawUnit)
  for (const dimension of accepted) {
    const factor = lookupUnit(dimension, unit)
    if (factor !== undefined)
      return Result.succeed({
        value: value * factor + lookupOffset(dimension, unit),
        dimension,
        text,
      })
  }
  const actual = dimensionOfUnit(unit)
  if (actual !== undefined)
    return Result.fail({ kind: "wrong-quantity", number, unit: rawUnit, expected, actual })
  const other = OTHER_QUANTITIES[unit.toLowerCase()]
  if (other !== undefined)
    return Result.fail({
      kind: "wrong-quantity",
      number,
      unit: rawUnit,
      expected,
      actual: { noun: other },
    })
  return Result.fail({ kind: "unknown-unit", number, unit: rawUnit, expected })
}

/** A unit Loadpath reads in any dimension, or names as another quantity ("Nm"). */
const isKnownUnit = (unit: string): boolean => {
  const u = normaliseUnit(unit)
  return dimensionOfUnit(u) !== undefined || OTHER_QUANTITIES[u.toLowerCase()] !== undefined
}

/** A value part-way through arithmetic: no dimension for a plain number, and its first unit. */
interface Partial {
  readonly value: number
  readonly dimension: Dimension | null
  /** The first unit written for this value, as written ("kN"): the result is said in it. */
  readonly unit: string | null
}

/** Work out an arithmetic tree whose every unit is one of `accepted`. */
const evaluate = (
  e: Expression,
  accepted: readonly [Dimension, ...Dimension[]],
  within: string,
): Result.Result<Partial, QuantityProblem> => {
  const expected = accepted[0]
  switch (e.kind) {
    case "term": {
      if (e.unit === null)
        return Result.succeed({ value: Number(e.number), dimension: null, unit: null })
      return Result.mapBoth(parsePlain(`${e.number} ${e.unit}`, accepted), {
        onSuccess: (p) => ({ value: p.value, dimension: p.dimension, unit: e.unit }),
        onFailure: (p) =>
          p.kind === "wrong-quantity" || p.kind === "unknown-unit" ? { ...p, within } : p,
      })
    }
    case "negate":
      return Result.map(evaluate(e.of, accepted, within), (v) => ({ ...v, value: -v.value }))
    case "binary":
      return Result.flatMap(evaluate(e.left, accepted, within), (a) =>
        Result.flatMap(evaluate(e.right, accepted, within), (b) => combine(e, a, b, expected)),
      )
  }
}

const combine = (
  e: Extract<Expression, { kind: "binary" }>,
  a: Partial,
  b: Partial,
  expected: Dimension,
): Result.Result<Partial, QuantityProblem> => {
  switch (e.op) {
    case "+":
    case "-": {
      if ((a.dimension === null) !== (b.dimension === null))
        return Result.fail({ kind: "bare-in-sum", expected })
      if (a.dimension !== null && b.dimension !== null && a.dimension !== b.dimension) {
        const right = firstTerm(e.right)
        return Result.fail({
          kind: "wrong-quantity",
          number: right.number,
          unit: right.unit ?? "",
          expected: a.dimension,
          actual: b.dimension,
        })
      }
      return Result.succeed({
        value: e.op === "+" ? a.value + b.value : a.value - b.value,
        dimension: a.dimension,
        unit: a.unit ?? b.unit,
      })
    }
    case "*":
      if (a.dimension !== null && b.dimension !== null)
        return Result.fail({ kind: "unit-product", expected })
      return Result.succeed({
        value: a.value * b.value,
        dimension: a.dimension ?? b.dimension,
        unit: a.unit ?? b.unit,
      })
    case "/":
      if (b.dimension !== null) return Result.fail({ kind: "unit-product", expected })
      if (b.value === 0) return Result.fail({ kind: "divide-by-zero", expected })
      return Result.succeed({ value: a.value / b.value, dimension: a.dimension, unit: a.unit })
  }
}

/** The leftmost number and unit of a tree, to name it when it is the wrong quantity. */
const firstTerm = (e: Expression): Extract<Expression, { kind: "term" }> => {
  if (e.kind === "term") return e
  return firstTerm(e.kind === "negate" ? e.of : e.left)
}

/** A result in the unit it was written in, to 12 significant figures: "2.3 kN". */
const resultText = (value: number, dimension: Dimension, unit: string): string => {
  const factor = lookupUnit(dimension, normaliseUnit(unit)) ?? 1
  return `${formatDataNumber(value / factor, 12)} ${unit}`
}

const ARITHMETIC_RE = /\+|\s[-*/]|[-*/]\s|^\(|\)$/

/**
 * Parse "<number> <unit>", or arithmetic over such terms ("1200 N / 4", "2 kN + 300 N"), where every
 * unit belongs to one of `accepted`. Temperatures take no arithmetic: their units have different
 * zeros, so "20 °C + 5 K" has no single meaning.
 */
const parseIn = (
  input: string,
  accepted: readonly [Dimension, ...Dimension[]],
): Result.Result<Parsed, QuantityProblem> => {
  const plain = parsePlain(input, accepted)
  if (Result.isSuccess(plain) || accepted.includes("temperature")) return plain
  const text = input.trim()
  const tree = parseExpression(text, isKnownUnit)
  // One number and unit: the plain parser's reason is the one to give.
  if (Result.isSuccess(tree) && tree.success.kind === "term") return plain
  if (Result.isFailure(tree)) {
    // Written as arithmetic (a "+", a spaced operator, a bracket around it): say what is wrong
    // with the sum. Otherwise ("lots N", "5 furlongs") the plain parser's reason stands.
    return ARITHMETIC_RE.test(text.replace(/^[+-]/, ""))
      ? Result.fail({ kind: "syntax", detail: tree.failure, expected: accepted[0] })
      : plain
  }
  return Result.flatMap(
    evaluate(tree.success, accepted, text),
    (v): Result.Result<Parsed, QuantityProblem> => {
      if (!Number.isFinite(v.value))
        return Result.fail({ kind: "not-finite", expected: accepted[0] })
      if (v.dimension === null || v.unit === null)
        return Result.fail({
          kind: "no-unit",
          number: formatDataNumber(v.value, 12),
          expected: accepted[0],
        })
      return Result.succeed({
        value: v.value,
        dimension: v.dimension,
        text: resultText(v.value, v.dimension, v.unit),
      })
    },
  )
}

/** parseIn with the agent's error, for parsers that have no field to phrase it. */
const parseInError = (
  input: string,
  accepted: readonly [Dimension, ...Dimension[]],
): Result.Result<Parsed, LoadpathError> =>
  Result.mapError(parseIn(input, accepted), (p) => quantityError(input, p, accepted))

/** Sign rule for a quantity field. Forces have a magnitude here; their direction is separate. */
export type SignRule = "positive" | "nonzero" | "any"

const checkSign = (
  value: number,
  dimension: Dimension,
  sign: SignRule,
): Result.Result<number, QuantityProblem> => {
  if (sign === "positive" && !(value > 0))
    return Result.fail({ kind: "not-positive", expected: dimension })
  if (sign === "nonzero" && value === 0) return Result.fail({ kind: "zero", expected: dimension })
  return Result.succeed(value)
}

/** A refused quantity: the problem as data, and the agent's error built from it. */
export interface QuantityRefusal {
  readonly problem: QuantityProblem
  readonly error: LoadpathError
}

const parseChecked = (
  input: string,
  accepted: readonly [Dimension, ...Dimension[]],
  sign: SignRule,
): Result.Result<Parsed, QuantityRefusal> =>
  Result.mapError(
    Result.flatMap(parseIn(input, accepted), (parsed) =>
      Result.map(checkSign(parsed.value, parsed.dimension, sign), (value) => ({
        ...parsed,
        value,
      })),
    ),
    (problem) => ({ problem, error: quantityError(input, problem, accepted) }),
  )

/**
 * Parse a quantity for a form field: like parseQuantity / parseForceOrMass, but a refusal also
 * carries its QuantityProblem, so the field can phrase it for people. `force-or-mass` takes a mass
 * as its weight.
 */
export const parseQuantityField = (
  input: string,
  dimension: Dimension | "force-or-mass",
  sign: SignRule,
): Result.Result<Parsed, QuantityRefusal> =>
  parseChecked(input, dimension === "force-or-mass" ? ["force", "mass"] : [dimension], sign)

/**
 * Parse a quantity string ("500 N", "0.5 in", "69 GPa") into internal units. Bare numbers and
 * wrong dimensions are rejected with a fix that names the expected dimension.
 */
export const parseQuantity = <D extends Dimension>(
  input: string,
  dimension: D,
  sign: SignRule = "any",
): Result.Result<Quantity<D>, LoadpathError> =>
  Result.mapBoth(parseChecked(input, [dimension], sign), {
    onSuccess: (parsed) => ({ value: inUnits(dimension, parsed.value), text: parsed.text }),
    onFailure: (r) => r.error,
  })

/**
 * Parse a force, also accepting a mass ("5 kg"), which is converted to its weight under
 * standard gravity. Used where a command allows "it holds a 5 kg bag".
 */
export const parseForceOrMass = (
  input: string,
  sign: SignRule = "positive",
): Result.Result<ForceQuantity, LoadpathError> =>
  Result.mapBoth(parseChecked(input, ["force", "mass"], sign), {
    onSuccess: ({ value, dimension, text }): ForceQuantity =>
      dimension === "mass"
        ? {
            value: inUnits("force", value * STANDARD_GRAVITY),
            text,
            mass: inUnits("mass", value),
          }
        : { value: inUnits("force", value), text, mass: null },
    onFailure: (r) => r.error,
  })

/** Relative tolerance applied to an exact query value such as "8 mm". */
export const EXACT_MATCH_TOLERANCE = 1e-3

const COMPARISON_RE = /^(<=|>=|≤|≥|<|>)\s*(.+)$/
const TOLERANCE_RE = /^(.+?)\s*(?:±|\+\/-|\+-)\s*(.+)$/

/**
 * Parse a query range: "8 mm" (within 0.1%), "8 mm ± 0.5 mm", "8 mm +/- 0.5 mm", "<10 mm",
 * "<= 10 mm", "> 50 mm^2".
 */
export const parseRange = <D extends Dimension>(
  input: string,
  dimension: D,
): Result.Result<QuantityRange<D>, LoadpathError> => {
  const text = input.trim()
  const asInternal = (n: number): InternalUnits[D] => inUnits(dimension, n)
  const comparison = COMPARISON_RE.exec(text)
  if (comparison !== null) {
    const op = comparison[1] ?? ""
    const exclusive = op === "<" || op === ">"
    return Result.map(parseInError(comparison[2] ?? "", [dimension]), ({ value }) =>
      op.startsWith("<") || op === "≤"
        ? { min: null, max: asInternal(value), exclusive, text }
        : { min: asInternal(value), max: null, exclusive, text },
    )
  }
  const tolerance = TOLERANCE_RE.exec(text)
  if (tolerance !== null) {
    return Result.flatMap(parseInError(tolerance[1] ?? "", [dimension]), (centre) =>
      Result.map(parseInError(tolerance[2] ?? "", [dimension]), (plusMinus) => {
        const band = Math.abs(plusMinus.value)
        return {
          min: asInternal(centre.value - band),
          max: asInternal(centre.value + band),
          exclusive: false,
          text,
        }
      }),
    )
  }
  return Result.match(parseInError(text, [dimension]), {
    onSuccess: ({ value }) => {
      const band = Math.abs(value) * EXACT_MATCH_TOLERANCE
      return Result.succeed({
        min: asInternal(value - band),
        max: asInternal(value + band),
        exclusive: false,
        text,
      })
    },
    onFailure: (error) =>
      Result.fail(
        error._tag === "QuantityInvalid"
          ? loadpathError(
              "QuantityInvalid",
              `"${input}" is not a range of ${DIMENSIONS[dimension].noun}.`,
              `Write an exact value ("${DIMENSIONS[dimension].example}"), a band ("${DIMENSIONS[dimension].example} ± ${DIMENSIONS[dimension].example}"), or a comparison ("< ${DIMENSIONS[dimension].example}", ">= ${DIMENSIONS[dimension].example}").`,
            )
          : error,
      ),
  })
}

export const rangeContains = <D extends Dimension>(
  range: QuantityRange<D>,
  value: number,
): boolean =>
  range.exclusive
    ? (range.min === null || value > range.min) && (range.max === null || value < range.max)
    : (range.min === null || value >= range.min) && (range.max === null || value <= range.max)

/** Format an internal value with its internal unit: 500 → "500 N", 0.123456 → "0.1235 mm". */
export const formatQuantity = (value: number, dimension: Dimension): string =>
  `${formatNumber(value)} ${displayUnit(DIMENSIONS[dimension].internal)}`

/**
 * A unit as people read it: "mm²", "W/(m²·K)". Agents may type "mm^2" and "W/(m^2*K)"; nothing
 * Loadpath shows has a caret. The parser reads both.
 */
export const displayUnit = (unit: string): string =>
  unit.replaceAll("^2", "²").replaceAll("^3", "³").replaceAll("*", "·")

/** Every dimension a quantity can have. */
export const DIMENSION_NAMES: readonly Dimension[] = Struct.keys(DIMENSIONS)
