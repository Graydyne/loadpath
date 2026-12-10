import {
  type DesignStanding,
  OUTCOME_WORDS,
  type VerdictDiff,
  type VerdictOutcome,
  formatFactor,
  massChangeText,
  massText,
} from "@loadpath/contracts"

/*
 * The verdict card's one change line: what moved since the last run and where this version
 * stands, in as few words as say it. "Up from 1.89 last run, now holds. New best, 4 g lighter
 * than candidate 4." With a goal, the mass is said against the best, not the run before (which
 * may have been a version that could not count). The full paragraph (diffLine) and the design
 * line stay behind "What changed", and agents and the CLI print those.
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

/** "4 g lighter." than the run before; null when the mass did not change as shown. */
const massOf = (diff: VerdictDiff): string | null => {
  const p = diff.previous.massKg
  const c = diff.current.massKg
  if (p === null || c === null || massText(p) === massText(c)) return null
  return `${massChangeText(c - p)} ${c < p ? "lighter" : "heavier"}.`
}

const STANDING: { readonly [K in DesignStanding["kind"]]: (s: DesignStanding) => string } = {
  first: () => "Best so far.",
  newBest: (s) => (s.gain === null ? "New best." : `New best, ${s.gain}.`),
  behind: (s) => (s.best === null ? "Not the best." : `Candidate ${s.best.n} is still best.`),
  wouldWin: (s) => `Can't count: ${s.candidate.brief ?? "not eligible"}.`,
  ineligible: (s) => `Can't count: ${s.candidate.brief ?? "not eligible"}.`,
  again: (s) =>
    s.best?.n === s.candidate.n
      ? `Back to the best, candidate ${s.candidate.n}.`
      : s.best === null
        ? `Same as candidate ${s.candidate.n}.`
        : `Same as candidate ${s.candidate.n}; candidate ${s.best.n} is still best.`,
}

/** The card's change line; null on a first run with no goal. */
export function changeBrief(
  diff: VerdictDiff | undefined,
  design: DesignStanding | undefined,
): string | null {
  const parts = [
    diff === undefined ? null : strengthOf(diff),
    // With a goal the standing says the mass against the best; the run before is not the news.
    diff === undefined || design !== undefined ? null : massOf(diff),
    design === undefined ? null : STANDING[design.kind](design),
  ].filter((p) => p !== null)
  return parts.length === 0 ? null : parts.join(" ")
}
