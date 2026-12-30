import { type CriteriaOf, NO_MOTION, formatNumber, formatQuantity } from "@loadpath/contracts"
import type { Verdict } from "../verdict"
import { VERDICT_PASS, passingVerdict } from "../verdict"

/*
 * The verdicts of the heat studies (docs/specs/study-types/05 §7 and 08 §7): the hottest point
 * against `maxTemperature`. Without a limit the verdict is unchecked and reports the peak: a
 * temperature is neither good nor bad until something says how hot is too hot.
 */

/** "71 °C": a temperature in the verdict's own words. */
export const temperatureWords = (celsius: number): string => formatQuantity(celsius, "temperature")

/** "6 min 40 s", "45 s", "2 h 5 min": a time in the run, to the second below an hour. */
export const durationWords = (seconds: number): string => {
  if (seconds < 120) return `${formatNumber(seconds, 3)} s`
  if (seconds < 7200) {
    const whole = Math.round(seconds)
    const s = whole % 60
    return `${Math.floor(whole / 60)} min${s === 0 ? "" : ` ${s} s`}`
  }
  const minutes = Math.round(seconds / 60)
  const m = minutes % 60
  return `${Math.floor(minutes / 60)} h${m === 0 ? "" : ` ${m} min`}`
}

export interface ThermalVerdictInput {
  readonly criteria: Pick<CriteriaOf<"thermal">, "maxTemperature">
  /** The hottest point, °C. */
  readonly peak: number
}

export const thermalVerdictOf = ({ criteria, peak }: ThermalVerdictInput): Verdict => {
  const limit = criteria.maxTemperature
  const hottest = `the hottest point is ${temperatureWords(peak)}`
  if (limit === null)
    return {
      outcome: "unchecked",
      headline: `The hottest point is ${temperatureWords(peak)}. Set a temperature limit to judge it.`,
      pass: VERDICT_PASS.unchecked,
      motion: NO_MOTION,
      missed: [],
    }
  if (peak > limit.value)
    return {
      outcome: "fails",
      headline: `Fails: ${hottest}, ${formatNumber(peak - limit.value)} K over the ${limit.text} limit.`,
      pass: VERDICT_PASS.fails,
      motion: NO_MOTION,
      missed: ["maxTemperature"],
    }
  return passingVerdict("holds", `Holds: ${hottest}, under the ${limit.text} limit.`, NO_MOTION)
}

export interface TransientVerdictInput {
  readonly criteria: Pick<CriteriaOf<"transientThermal">, "maxTemperature">
  /** The hottest point over the run, °C, and when, s. */
  readonly peak: { readonly value: number; readonly time: number }
  /** How long the run is, s. */
  readonly duration: number
  /** When the hottest point first passed the limit, s; null when it never did (or no limit). */
  readonly firstExceeds: number | null
}

export const transientVerdictOf = ({
  criteria,
  peak,
  duration,
  firstExceeds,
}: TransientVerdictInput): Verdict => {
  const limit = criteria.maxTemperature
  const by =
    peak.time >= duration * (1 - 1e-9)
      ? `by ${durationWords(duration)}`
      : `at ${durationWords(peak.time)}`
  if (limit === null)
    return {
      outcome: "unchecked",
      headline: `The hottest point reaches ${temperatureWords(peak.value)} ${by}. Set a temperature limit to judge it.`,
      pass: VERDICT_PASS.unchecked,
      motion: NO_MOTION,
      missed: [],
    }
  if (firstExceeds !== null)
    return {
      outcome: "fails",
      headline: `Fails: reaches the ${limit.text} limit after ${durationWords(firstExceeds)}, and ${temperatureWords(peak.value)} ${by}.`,
      pass: VERDICT_PASS.fails,
      motion: NO_MOTION,
      missed: ["maxTemperature"],
    }
  return passingVerdict(
    "holds",
    `Holds: the hottest point reaches ${temperatureWords(peak.value)} ${by}, under the ${limit.text} limit.`,
    NO_MOTION,
  )
}
