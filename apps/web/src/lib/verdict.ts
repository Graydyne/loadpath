import {
  type Problem,
  type ResultSummary,
  type SuggestedFix,
  formatNumber,
  matchSummary,
  personWords,
  plural,
  tidyNumbers,
} from "@loadpath/contracts"
import { QUALITY_WORD, type ReportCheck, reportCheck } from "@loadpath/report"
import {
  type HeadlineParts,
  UNTRUSTED_HEADLINE,
  splitHeadline,
  verdictTitle,
} from "@loadpath/study"
import {
  type HeatBudget,
  type TemperatureHistory,
  VERDICT_NUMBERS,
  type VerdictNumbers,
} from "./analysis-kinds"
import { capitalise } from "./format"

/*
 * The verdict as the UI shows it: one headline, three figures, short check lines and the
 * singular spots. Built from the summary's structured fields, never by re-printing its prose,
 * so each fact appears once. The VerdictCard, the legend and the report page all read this.
 */

export type QualityBadge = ResultSummary["quality"]["badge"]
export type CheckStatus = ResultSummary["quality"]["checks"][number]["status"]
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
  /**
   * The server's sentence for any status: what was checked and how it came out, with its limit.
   * Null when the card's lead already gives it: the check that left the run without a verdict.
   */
  readonly message: string | null
}

export interface SingularSpot {
  readonly key: string
  /** What every surface calls it: "the edge of the fixed support" (contracts singularName). */
  readonly name: string
  /** Where it is: "The edge of the right hole on the underside of the base". */
  readonly place: string
  /** "118 → 152 MPa when refined, +29%"; the growth alone for a run that kept no stresses. */
  readonly evidence: string
  readonly why: string
  readonly advice: string
  readonly at: readonly [number, number, number]
  readonly fix: SuggestedFix | null
}

/** The server's headline, verbatim, split so the outcome's word can be styled (@loadpath/study). */
export type Headline = HeadlineParts

export interface VerdictView {
  /** The server's full sentence: the report and agents read it. */
  readonly headline: Headline
  /** The card's short title from study's verdict model: "Fails on displacement and safety factor". */
  readonly title: Headline
  /** The judged numbers, one sentence each: "Displacement 4.94 mm, limit 3 mm.", "Safety factor 1.36, target 2." */
  readonly facts: readonly string[]
  /** The card's lead: judged numbers only, the safety factor always: "Safety factor 2.07 (target 2)." */
  readonly brief: readonly string[]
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
  /** Where the heat goes, for a run that solved heat; null otherwise. */
  readonly heat: HeatBudget | null
  /** The hottest and coldest point over time, for a transient run; null otherwise. */
  readonly history: TemperatureHistory | null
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

/** A note that asks for what the verdict's fix does: "Set a target safety factor to …". */
const restatesFix = (note: string): boolean => /^Set a target\b/i.test(note)

/**
 * The card's short title from study's verdict model. A run that failed its checks says only that
 * there is no verdict: the quality beside it says why. A heat type that fails on no other criterion
 * failed on its temperature limit.
 */
function cardTitle(
  { outcome, motion, headline }: ResultSummary["verdict"],
  n: VerdictNumbers,
): string {
  if (headline === UNTRUSTED_HEADLINE) return "No verdict"
  const failing = n.order.some((c) => c.state === "fail")
  if (outcome === "fails" && n.judgesTemperature && !failing) return "Fails on temperature"
  return verdictTitle(outcome, n.order, motion)
}

/** A check's message, which agents read too, for a person. */
const checkWords = (message: string): string => tidyNumbers(personWords(message))

/**
 * The setup warnings a run was made with that still stand, for beside the verdict: a pass with a
 * load on the wrong face reads as good news without them.
 */
export const standingWarnings = (
  s: ResultSummary,
  problems: readonly Problem[],
): readonly string[] =>
  s.verdict.notes.filter((note) => problems.some((p) => p.message === note)).map(checkWords)

/** The verdict as the card shows it, judged against the limits the run itself was solved with. */
export function verdictView(s: ResultSummary): VerdictView {
  const untrusted = s.verdict.headline === UNTRUSTED_HEADLINE
  const checks = s.quality.checks.map((c): CheckLine => ({
    ...reportCheck(c, s),
    // A pass needs no paragraph, singularities explain themselves below, and a check with a
    // value already says it in its line.
    detail:
      c.status === "pass" || c.id === "singularity" || c.value !== undefined
        ? null
        : checkWords(c.message),
    fix: c.status === "pass" ? null : (c.fix ?? null),
    message: untrusted && c.message === s.verdict.detail ? null : checkWords(c.message),
  }))
  // The type's own numbers: one table entry per analysis type (analysis-kinds.ts).
  const numbers = matchSummary(s, VERDICT_NUMBERS)
  const refused = s.verdict.outcome === "refused"
  return {
    headline: splitHeadline(s.verdict.outcome, tidyNumbers(s.verdict.headline)),
    title: splitHeadline(s.verdict.outcome, cardTitle(s.verdict, numbers)),
    // A refused run has no numbers: its facts are the reason the server gives.
    facts: refused
      ? [tidyNumbers(capitalise(s.verdict.headline.replace(/^[^:]*:\s*/, "")))]
      : numbers.facts,
    brief: refused
      ? [tidyNumbers(capitalise(s.verdict.headline.replace(/^[^:]*:\s*/, "")))]
      : numbers.brief,
    fix: s.verdict.fix ?? null,
    // Why there is no verdict is said whole, with its numbers and limit.
    place: checkWords(untrusted ? s.verdict.detail : placeSentence(s.verdict.detail)),
    badge: s.quality.badge,
    quality: BADGE[s.quality.badge].label,
    figures: numbers.figures,
    checks,
    singular: numbers.singular,
    // A note that only says what the fix action does ("Set a target …") is the action's job.
    notes: s.verdict.notes.filter((n) => !(s.verdict.fix && restatesFix(n))).map(checkWords),
    heat: refused ? null : numbers.heat,
    history: refused ? null : numbers.history,
    mesh: `${plural(s.mesh.elements, { one: "element", other: "elements" })} · ${formatNumber(s.mesh.size, 3)} mm`,
  }
}
