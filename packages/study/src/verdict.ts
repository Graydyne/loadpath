import {
  type MaterialProperties,
  type VerdictOutcome,
  formatFactor,
  formatNumber,
} from "@loadpath/contracts"
import type { Criteria } from "./model"

/*
 * The verdict: which outcome the numbers give against the user's criteria, and the headline
 * that says it. One verb per outcome (VERDICT_WORD); the headline names every failing criterion,
 * worst first, so no failure hides in the numbers. Browser-safe: the server and the web app's
 * in-browser mock both call this, so they cannot disagree.
 */

export interface VerdictInput {
  /** The study's pass/fail criteria, as set. */
  readonly criteria: Criteria
  /** Trusted minimum safety factor; null when there is none (no yield strength, all singular). */
  readonly minSf: number | null
  /** Largest displacement, mm. */
  readonly displacement: number
  /** Trusted peak von Mises, MPa; null when every hot spot is singular. */
  readonly peakVonMises: number | null
  readonly material: Pick<MaterialProperties, "name" | "yield">
}

export interface Verdict {
  readonly outcome: VerdictOutcome
  readonly headline: string
  readonly pass: boolean | null
}

/** The verb that opens the headline, and what `pass` is, for each outcome. */
export const VERDICT_WORD: { readonly [K in VerdictOutcome]: string | null } = {
  holds: "Holds",
  fails: "Fails",
  yields: "Yields",
  unchecked: null,
  refused: null,
}
export const VERDICT_PASS: { readonly [K in VerdictOutcome]: boolean | null } = {
  holds: true,
  fails: false,
  yields: false,
  unchecked: null,
  refused: null,
}

interface Criterion {
  readonly state: "pass" | "fail" | "unknown"
  /** How far past its limit (>1 fails): sorts failures worst first. */
  readonly severity: number
  /** "safety factor 1.36 against a target of 2" */
  readonly text: string
}

/** Why there is no safety factor, as the headline of an unchecked verdict. */
const noSafetyFactor = ({ material, peakVonMises }: VerdictInput): string =>
  material.yield === null
    ? `Peak stress ${peakVonMises === null ? "not reported" : `${formatNumber(peakVonMises)} MPa`}; no safety factor because ${material.name} has no yield strength.`
    : "No trusted peak stress: every hot spot is a singularity."

const criteriaOf = (input: VerdictInput): Criterion[] => {
  const { minSf, displacement } = input
  const target = input.criteria.targetSafetyFactor
  const maxDisplacement = input.criteria.maxDisplacement
  const out: Criterion[] = []
  if (target !== null) {
    out.push(
      minSf === null
        ? { state: "unknown", severity: 0, text: "safety factor" }
        : {
            state: minSf >= target ? "pass" : "fail",
            severity: target / minSf,
            text: `safety factor ${formatFactor(minSf)} against a target of ${formatNumber(target)}`,
          },
    )
  } else if (minSf !== null && minSf < 1) {
    // No target, but stress above yield fails regardless.
    out.push({
      state: "fail",
      severity: 1 / minSf,
      text: `safety factor ${formatFactor(minSf)}, below 1`,
    })
  }
  if (maxDisplacement !== null) {
    const fails = displacement > maxDisplacement.value
    out.push({
      state: fails ? "fail" : "pass",
      severity: displacement / maxDisplacement.value,
      text: `displacement ${formatNumber(displacement, 3)} mm ${fails ? "against" : "within"} a ${maxDisplacement.text} limit`,
    })
  }
  return out
}

const sentence = (word: string, parts: readonly Criterion[]): string =>
  `${word}: ${parts.map((c) => c.text).join(", and ")}.`

export const verdictOf = (input: VerdictInput): Verdict => {
  const all = criteriaOf(input)
  const failing = all.filter((c) => c.state === "fail").toSorted((a, b) => b.severity - a.severity)
  const passing = all.filter((c) => c.state === "pass")
  const unknown = all.some((c) => c.state === "unknown")
  const outcome: VerdictOutcome =
    input.minSf !== null && input.minSf < 1
      ? "yields"
      : failing.length > 0
        ? "fails"
        : unknown || passing.length === 0
          ? "unchecked"
          : "holds"
  const word = VERDICT_WORD[outcome]
  const headline = (() => {
    if (word !== null) return sentence(word, outcome === "holds" ? passing : failing)
    const known = passing.length === 0 ? "" : ` ${capitalised(sentence("", passing).slice(2))}`
    if (input.minSf === null) return `${noSafetyFactor(input)}${known}`
    return `No pass/fail criteria set: minimum safety factor ${formatFactor(input.minSf)}.`
  })()
  return { outcome, headline, pass: VERDICT_PASS[outcome] }
}

const capitalised = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1)

/** A headline split so its verb can be styled: `word + rest` is the headline; `failed` colours it. */
export interface HeadlineParts {
  readonly word: string | null
  readonly rest: string
  readonly failed: boolean
}

export const splitHeadline = (outcome: VerdictOutcome, headline: string): HeadlineParts => {
  const word = VERDICT_WORD[outcome]
  const failed = VERDICT_PASS[outcome] === false
  return word !== null && headline.startsWith(word)
    ? { word, rest: headline.slice(word.length), failed }
    : { word: null, rest: headline, failed }
}
