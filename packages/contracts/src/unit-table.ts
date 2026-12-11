import type { Dimension, InternalUnits } from "./units"

/*
 * The units table: every unit Loadpath reads, as its size in the internal unit of its dimension
 * (mm, N, MPa, t, s, ...). The parser in units.ts reads it, and `toUnit`, `convert` and
 * `unitRatio` below are the only way code outside it turns one unit into another
 * (test/no-unit-factors.test.ts refuses a factor typed in place).
 */

/** One pound-force in N, one inch and one foot in mm: the imperial units below derive from them. */
const LBF = 4.4482216152605
const INCH = 25.4
const FOOT = 304.8
const DEGREE = Math.PI / 180
/** International Table Btu: 1 Btu/(lb·°F) is 4186.8 J/(kg·K) exactly. */
const BTU_PER_LB_F = 4186.8

export interface DimensionInfo {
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

export const UNIT_TABLE = {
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
      "Btu/(lb*F)": BTU_PER_LB_F * 1e6,
      "Btu/lb/F": BTU_PER_LB_F * 1e6,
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
    units: { "mm/s": 1, "m/s": 1e3, "km/s": 1e6, "km/h": 1e6 / 3600, "ft/min": FOOT / 60 },
  },
} as const satisfies Readonly<Record<Dimension, DimensionInfo>>

type Table = typeof UNIT_TABLE

/** A unit of `D` the table knows: "GPa" for pressure, "kg" for mass. */
export type UnitOf<D extends Dimension> = keyof Table[D]["units"] & string

/** A unit's size; UnitOf has already checked that the table has it. */
const scaleOf = (dimension: Dimension, unit: string): number => {
  const info: DimensionInfo = UNIT_TABLE[dimension]
  return info.units[unit] ?? Number.NaN
}

const offsetOf = (dimension: Dimension, unit: string): number => {
  const info: DimensionInfo = UNIT_TABLE[dimension]
  return info.offsets?.[unit] ?? 0
}

/** An internal value in another unit of its dimension: toUnit("pressure", material.E, "GPa") → 69. */
export const toUnit = <D extends Dimension>(
  dimension: D,
  value: InternalUnits[D],
  unit: UnitOf<D>,
): number => (value - offsetOf(dimension, unit)) / scaleOf(dimension, unit)

/** `value` written in `from`, in `to` instead: convert("mass", 0.43, "kg", "g") → 430. */
export const convert = <D extends Dimension>(
  dimension: D,
  value: number,
  from: UnitOf<D>,
  to: UnitOf<D>,
): number =>
  (value * scaleOf(dimension, from) + offsetOf(dimension, from) - offsetOf(dimension, to)) /
  scaleOf(dimension, to)

/** How many of `to` make one `from`: unitRatio("pressure", "ksi", "MPa") → 6.894757…. */
export const unitRatio = <D extends Dimension>(
  dimension: D,
  from: UnitOf<D>,
  to: UnitOf<D>,
): number => scaleOf(dimension, from) / scaleOf(dimension, to)
