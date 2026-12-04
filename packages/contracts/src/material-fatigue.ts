import type { Megapascals } from "./units"

/*
 * Stress-life (S-N) curves for the material library, in internal units (MPa). They come from
 * published best-fit curves for smooth (unnotched, Kt = 1) axial specimens, so they describe the
 * mean life of polished coupons. A part's life also depends on its surface, size, notches and
 * the scatter the source quotes; a fatigue check must apply those factors on top.
 */

/**
 * Walker-type equivalent stress fit, as published for many alloys:
 * log10(N) = a − b·log10(Seq − c), with Seq = Smax·(1 − R)^m.
 * Below Seq = c the fit predicts no failure (a run-out).
 */
export interface EquivalentStressCurve {
  readonly kind: "equivalent-stress"
  readonly a: number
  readonly b: number
  readonly c: Megapascals
  /** The mean-stress exponent m. */
  readonly m: number
}

/**
 * A fit for fully reversed loading only (R = −1, zero mean stress):
 * log10(N) = a − b·log10(Sa − c), with Sa the stress amplitude.
 */
export interface FullyReversedCurve {
  readonly kind: "fully-reversed"
  readonly a: number
  readonly b: number
  readonly c: Megapascals
}

export type SNCurve = EquivalentStressCurve | FullyReversedCurve

export interface FatigueData {
  readonly curve: SNCurve
  /** The test the curve fits, in words: specimen, surface, loading, and the source's caveats. */
  readonly conditions: string
}

/** One constant-amplitude load cycle: its peak stress and R = Smin / Smax. */
export interface StressCycle {
  readonly maxStress: Megapascals
  readonly stressRatio: number
}

/**
 * Mean cycles to failure predicted by the curve, or null when the cycle lies below the curve's
 * threshold (no failure predicted) or outside what the curve describes (a fully reversed curve
 * asked about a cycle with a mean stress).
 */
export const cyclesToFailure = (curve: SNCurve, cycle: StressCycle): number | null => {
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
