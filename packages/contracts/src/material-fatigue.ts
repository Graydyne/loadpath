import type { Megapascals } from "./units"

/*
 * Stress-life (S-N) curves, in internal units (MPa). The library's come from published best-fit
 * curves for smooth (unnotched, Kt = 1) axial specimens, so they describe the mean life of
 * polished coupons. A custom or company material may carry one of three more kinds, each with
 * its source in words. A part's life also depends on its surface, size, notches and the scatter
 * the source quotes; a fatigue check applies those factors on top (packages/study/src/fatigue).
 */

/**
 * Walker-type equivalent stress fit, as published for many alloys:
 * log10(N) = a − b·log10(Seq − c), with Seq = Smax·(1 − R)^m.
 * Below Seq = c the fit predicts no failure (a run-out).
 */
interface EquivalentStressCurve {
  readonly kind: "equivalent-stress"
  readonly a: number
  readonly b: number
  readonly c: Megapascals
  /** The mean-stress exponent m. */
  readonly m: number
  /** The cycles the fit's data cover (read off its figure). */
  readonly range: CycleRange
  /** The stress ratios R the data were tested at: outside them the fit says nothing. */
  readonly ratios: { readonly min: number; readonly max: number }
}

/** The cycle counts a fit's data cover. */
interface CycleRange {
  readonly from: number
  readonly to: number
}

/**
 * A fit for fully reversed loading only (R = −1, zero mean stress):
 * log10(N) = a − b·log10(Sa − c), with Sa the stress amplitude.
 */
interface FullyReversedCurve {
  readonly kind: "fully-reversed"
  readonly a: number
  readonly b: number
  readonly c: Megapascals
  /** The cycles the fit's data cover (read off its figure). */
  readonly range: CycleRange
}

/**
 * An endurance limit from rotating-bending tests of polished specimens, with the S-N line Budynas
 * and Nisbett draw from it (_Shigley's Mechanical Engineering Design_, 10th ed., §6-7 and §6-8):
 * from f·Su at 10³ cycles to the corrected endurance limit at 10⁶, and no failure below that limit.
 * Only steels and irons have such a limit.
 */
interface EnduranceCurve {
  readonly kind: "endurance"
  /** S'e: the polished rotating-beam specimen's endurance limit. */
  readonly limit: Megapascals
  /** The fraction of the ultimate strength the part withstands for 10³ cycles (Shigley Fig. 6-18). */
  readonly f: number
}

/** The test the data come from: decides whether Marin's load and size factors apply. */
export type FatigueTest = "axial" | "rotatingBending"

/**
 * Basquin's power law in cycles, σa = a·N^b (Shigley eq. 6-13), over the cycles it was fitted,
 * at zero mean stress.
 */
interface BasquinCurve {
  readonly kind: "basquin"
  /** a, the amplitude the law gives at one cycle. */
  readonly coefficient: Megapascals
  /** b, the exponent (negative). */
  readonly exponent: number
  /** The cycles the fit covers: no life is read outside them. */
  readonly from: number
  readonly to: number
  readonly test: FatigueTest
}

/** Measured points, cycles rising and amplitude falling, at zero mean stress. */
interface PointsCurve {
  readonly kind: "points"
  readonly points: readonly { readonly cycles: number; readonly amplitude: Megapascals }[]
  readonly test: FatigueTest
}

export type SNCurve =
  EquivalentStressCurve | FullyReversedCurve | EnduranceCurve | BasquinCurve | PointsCurve
export type HandbookCurve = EquivalentStressCurve | FullyReversedCurve
export type { BasquinCurve, EnduranceCurve, PointsCurve }

export interface FatigueData {
  readonly curve: SNCurve
  /** The test the curve fits, in words: specimen, surface, loading, and the source's caveats. */
  readonly conditions: string
  /** Where the curve comes from, for a custom or company material: "Shigley Example 6-2". */
  readonly source?: string
}

/** One constant-amplitude load cycle: its peak stress and R = Smin / Smax. */
export interface StressCycle {
  readonly maxStress: Megapascals
  readonly stressRatio: number
}

/**
 * Mean cycles to failure predicted by a handbook curve, or null when the cycle lies below the
 * curve's threshold (no failure predicted) or outside what the curve describes (a fully reversed
 * curve asked about a cycle with a mean stress).
 */
export const cyclesToFailure = (curve: HandbookCurve, cycle: StressCycle): number | null => {
  const { maxStress, stressRatio } = cycle
  if (!(maxStress > 0) || !(stressRatio < 1)) return null
  const s =
    curve.kind === "equivalent-stress"
      ? maxStress * (1 - stressRatio) ** curve.m
      : stressRatio === -1
        ? maxStress
        : Number.NaN
  if (!(s > curve.c)) return null
  return 10 ** (curve.a - curve.b * Math.log10(s - curve.c))
}
