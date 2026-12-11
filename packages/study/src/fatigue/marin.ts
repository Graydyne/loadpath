import {
  type FatigueTest,
  type Loading,
  type Reliability,
  type Surface,
  SURFACE_WORDS,
  formatNumber,
} from "@loadpath/contracts"

/*
 * Marin's factors (J. Marin, _Mechanical Behavior of Engineering Materials_, Prentice-Hall, 1962),
 * with the values and formulas Budynas and Nisbett give in _Shigley's Mechanical Engineering
 * Design_, 10th ed., §6-9: each lowers a smooth specimen's fatigue strength to the part's. They
 * multiply into one factor that divides the part's stress before the curve is read, once.
 */

/** ka = a·Su^b with Su in MPa (Shigley Table 6-2); null: the specimens' own polished finish. */
const SURFACE_FIT: { readonly [K in Surface]: { readonly a: number; readonly b: number } | null } =
  {
    polished: null,
    ground: { a: 1.58, b: -0.085 },
    machined: { a: 4.51, b: -0.265 },
    hotRolled: { a: 57.7, b: -0.718 },
    asForged: { a: 272, b: -0.995 },
  }

/** The reliability factor ke for a survival probability (Shigley Table 6-5, 8 % scatter). */
const RELIABILITY_FACTOR: { readonly [K in `${Reliability}`]: number } = {
  "0.5": 1,
  "0.9": 0.897,
  "0.95": 0.868,
  "0.99": 0.814,
  "0.999": 0.753,
}

/** Shigley eq. 6-20, in mm: the size factor's two ranges and their fits. */
const SIZE_SMALL = { from: 2.79, to: 51, a: 1.24, b: -0.107 } as const
const SIZE_LARGE = { to: 254, a: 1.51, b: -0.157 } as const

/** Shigley eq. 6-26: axial loading of a curve measured in rotating bending. */
const AXIAL_LOAD_FACTOR = 0.85

export interface MarinInput {
  readonly surface: Surface
  readonly reliability: Reliability
  readonly loading: Loading
  /** The governing section's diameter, mm; null when none was given. */
  readonly size: number | null
  /** The material's ultimate strength, MPa. */
  readonly ultimate: number
  /** The test behind the curve: the load and size factors correct rotating bending only. */
  readonly test: FatigueTest
}

export interface MarinFactors {
  readonly surface: number
  readonly size: number
  readonly load: number
  readonly reliability: number
  readonly temperature: number
}

/** Each factor, and the product the stress is divided by. */
export const marinFactors = (m: MarinInput): MarinFactors => {
  const fit = SURFACE_FIT[m.surface]
  // A finish never does better than the polished specimens the curve was measured on.
  const surface = fit === null ? 1 : Math.min(1, fit.a * m.ultimate ** fit.b)
  const bending = m.test === "rotatingBending"
  const d = m.size
  const size =
    !bending || m.loading === "axial" || d === null || d < SIZE_SMALL.from
      ? 1
      : d <= SIZE_SMALL.to
        ? SIZE_SMALL.a * d ** SIZE_SMALL.b
        : SIZE_LARGE.a * Math.min(d, SIZE_LARGE.to) ** SIZE_LARGE.b
  return {
    surface,
    size,
    load: bending && m.loading === "axial" ? AXIAL_LOAD_FACTOR : 1,
    reliability: RELIABILITY_FACTOR[`${m.reliability}`],
    // Room temperature: the curves are measured there and the study has no temperature.
    temperature: 1,
  }
}

/** The product of the factors: the part's strength over the specimen's. */
export const marinProduct = (f: MarinFactors): number =>
  f.surface * f.size * f.load * f.reliability * f.temperature

const pct = (r: Reliability) => `${formatNumber(r * 100)} %`

/** One sentence naming every factor applied and where it comes from. */
export const marinWords = (m: MarinInput, f: MarinFactors): string => {
  const parts = [
    `surface ${formatNumber(f.surface, 3)} (${SURFACE_WORDS[m.surface]}${f.surface < 1 ? ", Shigley Table 6-2" : ""})`,
    `reliability ${formatNumber(f.reliability, 3)} (${pct(m.reliability)} survival${m.reliability === 0.5 ? ", the curve's own" : ", Shigley Table 6-5"})`,
    m.test === "axial"
      ? "size and load 1 (the curve comes from axial tests)"
      : `size ${formatNumber(f.size, 3)}${m.size === null || m.loading === "axial" ? "" : ` (${formatNumber(m.size)} mm, Shigley eq. 6-20)`}, load ${formatNumber(f.load, 3)} (${m.loading})`,
    "temperature 1 (room temperature)",
  ]
  return `Marin factors: ${parts.join(", ")}.`
}
