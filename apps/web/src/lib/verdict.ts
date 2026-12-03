import {
  type ResultSummary,
  type SuggestedFix,
  type VerdictOutcome,
  formatFactor,
  formatGrowth,
  formatNumber,
  plural,
  tidyNumbers,
} from "@loadpath/contracts"
import { QUALITY_WORD, type ReportCheck, reportCheck } from "@loadpath/report"
import { type HeadlineParts, VERDICT_PASS, splitHeadline } from "@loadpath/study"

/*
 * The verdict as the UI shows it: one headline, three figures, short check lines and the
 * singular spots. Built from the summary's structured fields, never by re-printing its prose,
 * so each fact appears once. The VerdictCard, the legend and the report page all read this.
 */

export type QualityBadge = ResultSummary["quality"]["badge"]
export type CheckStatus = ResultSummary["quality"]["checks"][number]["status"]
export type CheckId = ResultSummary["quality"]["checks"][number]["id"]
export type Tone = "pass" | "warn" | "fail" | "neutral"

export const BADGE: Record<QualityBadge, { readonly label: string; readonly tone: Tone }> = {
  green: { label: QUALITY_WORD.green, tone: "pass" },
  amber: { label: QUALITY_WORD.amber, tone: "warn" },
  red: { label: QUALITY_WORD.red, tone: "fail" },
}

/** A check as the report writes it, plus what the card adds: the server's sentence and a fix. */
export interface CheckLine extends ReportCheck {
  /** The server's sentence, only for a non-pass whose line does not already carry its value. */
  readonly detail: string | null
  /** The setup command that acts on a warning or failure, shown as one text action. */
  readonly fix: SuggestedFix | null
}

export interface SingularSpot {
  readonly key: string
  /** "Edge of hole3 on the underside of the base". */
  readonly place: string
  readonly growth: string
  readonly why: string
  readonly advice: string
  readonly at: readonly [number, number, number]
  readonly fix: SuggestedFix | null
}

/** The server's headline, verbatim, split so the outcome's word can be styled (@loadpath/study). */
export type Headline = HeadlineParts

export interface VerdictView {
  readonly headline: Headline
  /** The command that acts on the verdict's notes (e.g. setting a target). */
  readonly fix: SuggestedFix | null
  /** Where it is weakest, without numbers the figures row already gives. */
  readonly place: string
  readonly badge: QualityBadge
  /** The quality as a word for the sentence: "Trusted", "Trusted with caveats", "Not trusted". */
  readonly quality: string
  /** The key numbers the headline does not already name, quantity first: "von Mises 51 MPa of 276 yield". */
  readonly figures: readonly string[]
  readonly checks: readonly CheckLine[]
  readonly singular: readonly SingularSpot[]
  readonly notes: readonly string[]
  /** "26,001 elements · 1.95 mm". */
  readonly mesh: string
}

const firstSentence = (s: string): string => {
  const m = /^(.+?[.!?])(\s|$)/.exec(s.trim())
  return m?.[1] ?? s.trim()
}

/**
 * The sentence after the lead, without a numeric tail the stat row already shows:
 * "Weakest at the top of the base: von Mises 51.0 MPa against …" → "Weakest at the top of the base."
 */
function placeSentence(detail: string): string {
  const first = firstSentence(detail)
  const colon = first.indexOf(":")
  if (colon > 0 && /\d/.test(first.slice(colon))) return `${first.slice(0, colon).trim()}.`
  return first
}

const capitalise = (s: string): string => (s ? s[0]?.toUpperCase() + s.slice(1) : s)

const isFailure = (o: VerdictOutcome): boolean => VERDICT_PASS[o] === false

/**
 * Which criteria the headline names: a failing headline names exactly the failing criteria; any
 * other names every criterion set, or the safety factor when none is (docs/ARCHITECTURE.md).
 */
function namedInHeadline(
  s: ResultSummary,
  limit: { readonly value: number } | null,
): { readonly safetyFactor: boolean; readonly displacement: boolean } {
  const { min, target } = s.peaks.safetyFactor
  const disp = s.peaks.displacement.value
  const sfFails = min !== null && ((target !== null && min < target) || min < 1)
  const dispFails = limit !== null && disp !== null && disp > limit.value
  if (isFailure(s.verdict.outcome)) return { safetyFactor: sfFails, displacement: dispFails }
  return {
    safetyFactor: target !== null || limit === null,
    displacement: limit !== null,
  }
}

function figuresOf(
  s: ResultSummary,
  limit: { readonly value: number; readonly text: string } | null,
  yieldStress: number | null,
): string[] {
  const vm = s.peaks.vonMises
  const disp = s.peaks.displacement
  const sf = s.peaks.safetyFactor.min
  const named = namedInHeadline(s, limit)
  const parts: string[] = []
  if (sf !== null && !named.safetyFactor) parts.push(`safety factor ${formatFactor(sf)}`)
  if (vm.value !== null)
    parts.push(
      `von Mises ${formatNumber(vm.value)} MPa${yieldStress !== null ? ` of ${formatNumber(yieldStress)} yield` : ""}`,
    )
  if (disp.value !== null && !named.displacement)
    parts.push(`displacement ${formatNumber(disp.value, 3)} mm${limit ? ` of ${limit.text}` : ""}`)
  return parts
}

export function verdictView(
  s: ResultSummary,
  criteria: { readonly maxDisplacement: { readonly value: number; readonly text: string } | null },
  yieldStress: number | null,
): VerdictView {
  const checks = s.quality.checks.map((c): CheckLine => ({
    ...reportCheck(c, s),
    // A pass needs no paragraph, singularities explain themselves below, and a check with a
    // value already says it in its line.
    detail:
      c.status === "pass" || c.id === "singularity" || c.value !== undefined
        ? null
        : tidyNumbers(c.message),
    fix: c.status === "pass" ? null : (c.fix ?? null),
  }))
  return {
    headline: splitHeadline(s.verdict.outcome, s.verdict.headline),
    fix: s.verdict.fix ?? null,
    place: tidyNumbers(placeSentence(s.verdict.detail)),
    badge: s.quality.badge,
    quality: BADGE[s.quality.badge].label,
    figures: figuresOf(s, criteria.maxDisplacement, yieldStress),
    checks,
    singular: s.singularities.map((x, i) => ({
      key: `${x.at.join()}-${i}`,
      place: capitalise(x.region),
      growth: formatGrowth(x.growthPct),
      why: tidyNumbers(x.why),
      advice: tidyNumbers(x.advice),
      at: x.at,
      fix: x.fix ?? null,
    })),
    notes: s.verdict.notes.map(tidyNumbers),
    mesh: `${plural(s.mesh.elements, { one: "element", other: "elements" })} · ${formatNumber(s.mesh.size, 3)} mm`,
  }
}
