import { type ProjectVerdict, staticResultsOf } from "@loadpath/contracts"
import { type Study, needsItsPart } from "@loadpath/study"
import { keptRunBrief } from "../kept-results.ts"
import { setupKey } from "../last-run.ts"

/*
 * A project's last verdict, read from the results kept beside its study (kept-results.ts, the
 * results lane's format), never solved for. Current when the kept run solved the study's setup as
 * saved now, as study.open decides it (setupKey); otherwise it needs a re-run.
 */

/** The verdict of `study` given its results document's text (null: none kept). */
export const projectVerdict = (study: Study, resultsText: string | null): ProjectVerdict => {
  if (resultsText === null) return { state: "unsolved" }
  const brief = keptRunBrief(resultsText)
  // A damaged results file opens the study without results, which then needs a run.
  if (brief === null) return { state: "unsolved" }
  const current =
    brief.study.geometry.status !== "none" &&
    study.geometry.status !== "none" &&
    brief.study.geometry.source.sha256 === study.geometry.source.sha256 &&
    setupKey(brief.study) === setupKey(study)
  if (current && needsItsPart(brief.summary))
    return { state: "unopened", finishedAt: brief.finishedAt }
  return {
    state: current ? "current" : "stale",
    outcome: brief.summary.verdict.outcome,
    safetyFactor: staticResultsOf(brief.summary)?.peaks.safetyFactor.min ?? null,
    finishedAt: brief.finishedAt,
  }
}
