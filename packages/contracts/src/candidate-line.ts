import {
  type Candidate,
  type DesignStanding,
  type DesignState,
  betterThan,
  bestOf,
} from "./candidates"
import { formatPercent, formatTime } from "./format"
import { OBJECTIVE_BETTER, OBJECTIVE_TEXT, objectiveOf } from "./goal"

/*
 * The design loop's line after a run, one paragraph in plain words: which candidate the run is,
 * its value and constraints, and how it stands against the best. study_run and results_summary,
 * the CLI, the app's verdict card and its activity feed all print the line this builds.
 *
 *   Candidate 6: 212 g, safety factor 2.04 (target ≥ 2). New best, 9% lighter than candidate 4.
 *   Candidate 7 would be lighter (198 g) but isn't trusted: its peak sits at a sharp corner.
 *   Best is still candidate 6 (212 g).
 */

/** "Candidate 6: 212 g, safety factor 2.04 (target ≥ 2)" */
const head = (c: Candidate, quantity: string): string =>
  `Candidate ${c.n}: ${[c.value ?? `no ${quantity}`, ...c.constraints.filter((k) => k.set || !k.met).map((k) => k.text)].join(", ")}`

/** "9% lighter than candidate 4"; "as light as" rounding hides the difference. */
const margin = (better: string, c: Candidate, than: Candidate): string => {
  if (c.objective === null || than.objective === null || than.objective === 0)
    return `${better} than candidate ${than.n}`
  const pct = (Math.abs(c.objective - than.objective) / Math.abs(than.objective)) * 100
  return `${formatPercent(pct)} ${better} than candidate ${than.n}`
}

const bestClause = (best: Candidate | null, before: number | null): string => {
  if (best === null) return "No candidate meets the goal yet."
  const word = best.n === before ? "still" : "now"
  return `Best is ${word} candidate ${best.n} (${best.value ?? "unmeasured"}).`
}

/** The part's version as its sha256's first 12 hex digits: enough to tell exports apart. */
export const versionOf = (sha256: string): string => sha256.slice(0, 12)

/**
 * Which file version a candidate was, so a person or agent can go back to it: Loadpath never
 * rewrites the CAD. "Candidate 4 is plate.step as exported for the run at 2:04 PM (version
 * 1a2b3c4d5e6f); export that version again to go back to it."
 */
export const candidateVersionText = (c: Candidate, now: Date = new Date()): string =>
  `Candidate ${c.n} is ${c.file} as exported for the run at ${formatTime(c.finishedAt, now)} (version ${versionOf(c.sha256)}); export that version again to go back to it.`

/**
 * Where candidate `n` stands in `state`. `before` is the best's number before this run was
 * judged, so a best that moved (a version run again, now worse) says "now". Null when the state
 * has no candidate `n`.
 */
export const standingOf = (
  state: DesignState,
  n: number,
  before: number | null,
): DesignStanding | null => {
  const c = state.candidates.find((k) => k.n === n)
  if (c === undefined) return null
  const goal = state.goal
  const quantity = OBJECTIVE_TEXT[objectiveOf(goal)]
  const better = OBJECTIVE_BETTER[objectiveOf(goal)]
  const best = state.candidates.find((k) => k.n === state.best) ?? null
  // The best of the others: what this run is better or worse than.
  const rival = bestOf(
    goal,
    state.candidates.filter((k) => k.n !== n),
  )
  const said = ((): Pick<DesignStanding, "line" | "kind"> => {
    if (c.eligible) {
      if (best?.n !== c.n)
        return { kind: "behind", line: `${head(c, quantity)}. ${bestClause(best, before)}` }
      return rival === null
        ? { kind: "first", line: `${head(c, quantity)}. Best so far.` }
        : { kind: "newBest", line: `${head(c, quantity)}. New best, ${margin(better, c, rival)}.` }
    }
    const wouldWin =
      c.objective !== null &&
      rival !== null &&
      rival.objective !== null &&
      betterThan(goal, c.objective, rival.objective)
    const why = c.reason ?? ""
    return wouldWin
      ? {
          kind: "wouldWin",
          line: `Candidate ${c.n} would be ${better} (${c.value ?? ""}) but ${why}. ${bestClause(best, before)}`,
        }
      : {
          kind: "ineligible",
          line: `Candidate ${c.n}: ${c.value ?? `no ${quantity}`}; it ${why}. ${bestClause(best, before)}`,
        }
  })()
  return { ...said, candidate: c, best }
}
