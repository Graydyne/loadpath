import {
  type FatigueData,
  type FatigueTest,
  type MeanStressModel,
  MEAN_STRESS_WORDS,
  type SNCurve,
  formatNumber,
} from "@loadpath/contracts"
import { Result } from "effect"

/*
 * Reading a material's S-N curve for one cycle: the only place that looks at the curve's kind.
 * Every kind answers the same question (how many cycles does this amplitude and mean allow?) and
 * says where its data end, so nothing is read outside them: below the lowest tested stress or
 * past the last tested cycle count the answer is "beyond the data" with that count, a cap; above
 * the highest it is "short", which stress-life does not cover. Only a documented endurance limit
 * answers "endless".
 */

/** What the curve says about one cycle. */
export type LifeReading =
  /** Cycles to failure, within the data. */
  | { readonly kind: "life"; readonly cycles: number }
  /** More than `cycles`, where the data end: never extrapolated past them. */
  | { readonly kind: "beyond"; readonly cycles: number }
  /** Below a documented endurance limit: no failure predicted. */
  | { readonly kind: "endless" }
  /** Fewer than `cycles`, where the data start: low-cycle fatigue, which stress-life does not cover. */
  | { readonly kind: "short"; readonly cycles: number }

/** Shigley's S-N line for an endurance limit runs from 10³ to 10⁶ cycles (§6-8). */
const ENDURANCE_FROM = 1e3
const ENDURANCE_AT = 1e6

export interface CurveUse {
  /** Cycles allowed by a cycle of this amplitude and mean (MPa, mean at least 0). */
  readonly life: (amplitude: number, mean: number) => LifeReading
  /**
   * The fully reversed amplitude the curve is read at for this cycle, after mean stress and
   * Marin's factors (for a handbook fit with its own mean-stress model, its equivalent stress).
   */
  readonly equivalent: (amplitude: number, mean: number) => number
  /** The cycle counts the data cover; `to` is Infinity under a documented endurance limit. */
  readonly range: { readonly from: number; readonly to: number }
  /**
   * The stress ratios R a fit with its own mean-stress model was tested at; null for a curve at
   * zero mean stress, which the study's mean-stress line carries to any R.
   */
  readonly ratios: { readonly min: number; readonly max: number } | null
  /** True for a handbook fit, whose range is read off its MIL-HDBK-5J figure. */
  readonly handbook: boolean
  /** True when the curve fits mean stress itself (the study's model is not applied). */
  readonly ownMeanStress: boolean
  /** How mean stress is taken into account, in one sentence. */
  readonly meanStressWords: string
  /** The test behind the data, for Marin's load and size factors. */
  readonly test: FatigueTest
}

export interface CurveContext {
  readonly ultimate: number
  readonly yield: number | null
  readonly meanStress: MeanStressModel
  /** Marin's product: the part's strength over the specimens'. */
  readonly marin: number
}

/**
 * The fully reversed amplitude equivalent to a cycle with a mean stress (Shigley §6-12 and §6-14),
 * or Infinity when the mean alone reaches the strength the model divides by.
 */
const reversedAmplitude = (
  model: MeanStressModel,
  amplitude: number,
  mean: number,
  ultimate: number,
  yieldStrength: number,
): number => {
  const share =
    model === "goodman"
      ? mean / ultimate
      : model === "gerber"
        ? (mean / ultimate) ** 2
        : mean / yieldStrength
  return share >= 1 ? Number.POSITIVE_INFINITY : amplitude / (1 - share)
}

const SECTION: { readonly [K in MeanStressModel]: string } = {
  goodman: "the modified Goodman line, Shigley eq. 6-41",
  gerber: "the Gerber parabola, Shigley eq. 6-42",
  soderberg: "the Soderberg line, Shigley eq. 6-40",
}

/** A reading of `cycles` against the data's range. */
const within = (cycles: number, range: { from: number; to: number }): LifeReading =>
  !(cycles >= range.from)
    ? { kind: "short", cycles: range.from }
    : cycles > range.to
      ? { kind: "beyond", cycles: range.to }
      : { kind: "life", cycles }

/** Why a curve cannot be used for this material and setting. */
export interface CurveRefusal {
  readonly message: string
  readonly fix: string
}

/** How the study reads the material's curve, or why it cannot. */
export const curveUse = (
  data: FatigueData,
  ctx: CurveContext,
): Result.Result<CurveUse, CurveRefusal> => {
  const curve: SNCurve = data.curve
  const k = ctx.marin
  const yieldStrength = ctx.yield
  if (ctx.meanStress === "soderberg" && yieldStrength === null)
    return Result.fail({
      message: "The Soderberg line needs the material's yield strength, and it has none.",
      fix: 'Use the Goodman line (study.set analysis {"type": "fatigue", "meanStress": "goodman"}), or give the material a yield strength.',
    })
  const corrected = (amplitude: number, mean: number) =>
    reversedAmplitude(ctx.meanStress, amplitude, mean, ctx.ultimate, yieldStrength ?? ctx.ultimate)
  const studyModel = `Mean stress by ${SECTION[ctx.meanStress]}; a compressive mean is not credited.`
  switch (curve.kind) {
    case "equivalent-stress": {
      // The fit's own Walker-type model: Seq = Smax·(1 − R)^m (MIL-HDBK-5J).
      const equivalent = (amplitude: number, mean: number) => {
        const max = amplitude + mean
        return (max ** (1 - curve.m) * (2 * amplitude) ** curve.m) / k
      }
      return Result.succeed({
        equivalent,
        life: (amplitude, mean) => {
          const s = equivalent(amplitude, mean)
          return s <= curve.c
            ? { kind: "beyond", cycles: curve.range.to }
            : within(10 ** (curve.a - curve.b * Math.log10(s - curve.c)), curve.range)
        },
        range: curve.range,
        ownMeanStress: true,
        ratios: curve.ratios,
        handbook: true,
        meanStressWords: `Mean stress by the curve's own fit (equivalent stress Smax·(1 − R)^${formatNumber(curve.m)}); the ${MEAN_STRESS_WORDS[ctx.meanStress]} setting does not apply to it.`,
        test: "axial",
      })
    }
    case "fully-reversed": {
      const equivalent = (amplitude: number, mean: number) => corrected(amplitude, mean) / k
      return Result.succeed({
        equivalent,
        life: (amplitude, mean) => {
          const s = equivalent(amplitude, mean)
          return s <= curve.c
            ? { kind: "beyond", cycles: curve.range.to }
            : within(10 ** (curve.a - curve.b * Math.log10(s - curve.c)), curve.range)
        },
        range: curve.range,
        ownMeanStress: false,
        ratios: null,
        handbook: true,
        meanStressWords: studyModel,
        test: "axial",
      })
    }
    case "endurance": {
      // Shigley §6-8: Se = k·S'e at 10⁶ cycles; the line to f·Su at 10³ is not corrected.
      const se = k * curve.limit
      const top = curve.f * ctx.ultimate
      if (!(top > se))
        return Result.fail({
          message: `The endurance limit after Marin's factors (${formatNumber(se)} MPa) is not below ${formatNumber(curve.f)} of the ultimate strength (${formatNumber(top)} MPa), so the S-N line between 10³ and 10⁶ cycles cannot be drawn.`,
          fix: "Check the material's endurance limit, f and ultimate strength.",
        })
      const a = top ** 2 / se
      const b = -Math.log10(top / se) / 3
      const equivalent = (amplitude: number, mean: number) => corrected(amplitude, mean)
      return Result.succeed({
        equivalent,
        life: (amplitude, mean) => {
          const s = equivalent(amplitude, mean)
          if (s <= se) return { kind: "endless" }
          return within((s / a) ** (1 / b), { from: ENDURANCE_FROM, to: ENDURANCE_AT })
        },
        range: { from: ENDURANCE_FROM, to: Number.POSITIVE_INFINITY },
        ownMeanStress: false,
        ratios: null,
        handbook: false,
        meanStressWords: studyModel,
        test: "rotatingBending",
      })
    }
    case "basquin": {
      const equivalent = (amplitude: number, mean: number) => corrected(amplitude, mean) / k
      const range = { from: curve.from, to: curve.to }
      return Result.succeed({
        equivalent,
        life: (amplitude, mean) =>
          within((equivalent(amplitude, mean) / curve.coefficient) ** (1 / curve.exponent), range),
        range,
        ownMeanStress: false,
        ratios: null,
        handbook: false,
        meanStressWords: studyModel,
        test: curve.test,
      })
    }
    case "points": {
      const pts = curve.points
      const first = pts[0]
      const last = pts.at(-1)
      if (first === undefined || last === undefined)
        return Result.fail({
          message: "The material's S-N curve has no points.",
          fix: "Give at least two points.",
        })
      const equivalent = (amplitude: number, mean: number) => corrected(amplitude, mean) / k
      const range = { from: first.cycles, to: last.cycles }
      return Result.succeed({
        equivalent,
        life: (amplitude, mean) => {
          const s = equivalent(amplitude, mean)
          if (s > first.amplitude) return { kind: "short", cycles: first.cycles }
          if (s < last.amplitude) return { kind: "beyond", cycles: last.cycles }
          // Straight between neighbouring points on log-log axes; a flat run gives its first count.
          for (let i = 1; i < pts.length; i++) {
            const p = pts[i - 1] ?? first
            const q = pts[i] ?? last
            if (s < q.amplitude) continue
            if (q.amplitude === p.amplitude) return { kind: "life", cycles: p.cycles }
            const t = Math.log(s / p.amplitude) / Math.log(q.amplitude / p.amplitude)
            return {
              kind: "life",
              cycles: Math.exp(Math.log(p.cycles) + t * Math.log(q.cycles / p.cycles)),
            }
          }
          return { kind: "life", cycles: last.cycles }
        },
        range,
        ownMeanStress: false,
        ratios: null,
        handbook: false,
        meanStressWords: studyModel,
        test: curve.test,
      })
    }
  }
}

/**
 * The stress ratios a curve's own mean-stress fit was tested at, or null when the study's
 * mean-stress line carries it to any R.
 */
export const fitRatios = (curve: SNCurve): { readonly min: number; readonly max: number } | null =>
  curve.kind === "equivalent-stress" ? curve.ratios : null

/** The test behind a curve, before it is used: what Marin's load and size factors need. */
export const curveTest = (curve: SNCurve): FatigueTest =>
  curve.kind === "endurance"
    ? "rotatingBending"
    : curve.kind === "basquin" || curve.kind === "points"
      ? curve.test
      : "axial"
