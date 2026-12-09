import {
  type DesignStanding,
  OUTCOME_WORDS,
  type VerdictDiff,
  type VerdictOutcome,
  formatFactor,
  massText,
} from "@loadpath/contracts"

/*
 * The verdict card's one change line: what moved since the last run and where this version
 * stands, in as few words as say it. "Up from 1.89 last run, now holds. 4 g lighter. New best."
 * The full paragraph (diffLine) and the design line stay behind "What changed", and agents and
 * the CLI print those; only the card says it this short.
 */

/** Outcomes with no verdict to say "now" with. */
const NO_VERDICT: ReadonlySet<VerdictOutcome> = new Set(["unchecked", "refused"])

const nowPhrase = (diff: VerdictDiff): string | null =>
  diff.outcomeChanged && !NO_VERDICT.has(diff.current.outcome)
    ? `now ${OUTCOME_WORDS[diff.current.outcome].toLowerCase()}`
    : null

/** "Up from 1.89 last run, now holds."; "Now fails."; null when nothing to say. */
const strengthOf = (diff: VerdictDiff): string | null => {
  const p = diff.previous.safetyFactor
  const c = diff.current.safetyFactor
  const now = nowPhrase(diff)
  if (p === null || c === null || formatFactor(p) === formatFactor(c))
    return now === null ? null : `${now.charAt(0).toUpperCase()}${now.slice(1)}.`
  return `${c > p ? "Up" : "Down"} from ${formatFactor(p)} last run${now === null ? "" : `, ${now}`}.`
}

/** "4 g lighter."; null when the mass did not change as shown. */
const massOf = (diff: VerdictDiff): string | null => {
  const p = diff.previous.massKg
  const c = diff.current.massKg
  if (p === null || c === null || massText(p) === massText(c)) return null
  // A change is said in whole grams once it is a gram or more: "4 g lighter", not "4.26 g".
  const kg = Math.abs(c - p)
  const amount = kg >= 0.001 && kg < 1 ? `${Math.round(kg * 1000)} g` : massText(kg)
  return `${amount} ${c < p ? "lighter" : "heavier"}.`
}

const STANDING: { readonly [K in DesignStanding["kind"]]: (s: DesignStanding) => string } = {
  first: () => "Best so far.",
  newBest: () => "New best.",
  behind: (s) => (s.best === null ? "Not the best." : `Candidate ${s.best.n} is still best.`),
  wouldWin: (s) => `Can't count: ${s.candidate.brief ?? "not eligible"}.`,
  ineligible: (s) => `Can't count: ${s.candidate.brief ?? "not eligible"}.`,
}

/** The card's change line; null on a first run with no goal. */
export function changeBrief(
  diff: VerdictDiff | undefined,
  design: DesignStanding | undefined,
): string | null {
  const parts = [
    diff === undefined ? null : strengthOf(diff),
    diff === undefined ? null : massOf(diff),
    design === undefined ? null : STANDING[design.kind](design),
  ].filter((p) => p !== null)
  return parts.length === 0 ? null : parts.join(" ")
}
