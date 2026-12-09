import {
  type ResultSummary,
  type RunRecord,
  type VerdictDiff,
  staticResultsOf,
  staticSummaryOf,
  verdictDiff,
} from "@loadpath/contracts"
import { type Study, connectionWords, partMassKg } from "@loadpath/study"
import { setupKey } from "./last-run.ts"
import type { Core, RunResults } from "./state.ts"

/*
 * The study's last runs, as the verdict diff reads them (contracts design-diff.ts): each run's
 * verdict, weakest spot, mass and trust, newest last. The log lives in memory and beside the study
 * file (follow.ts writes it), so a diff against the run before survives a reopen even though that
 * run's fields are not kept. A sweep's variants are not runs of the study and are never logged.
 */

/** How many runs the log keeps: enough to read back through a design session. */
export const RUN_LOG_LENGTH = 10

/** What this module reads and writes of the session. */
type Logged = Pick<Core, "runs">

/** The body the weakest spot is in, in words, on a part of several bodies; nothing otherwise. */
const governingBody = (s: ReturnType<typeof staticSummaryOf>): { readonly body?: string } => {
  const handle = s?.peaks.governing?.body
  const name = s?.bodies?.find((b) => b.body === handle)?.name
  return handle === undefined || name === undefined ? {} : { body: name }
}

/** The record of `summary`, the run of `study` that finished at `finishedAt`. */
export const runRecordOf = (
  study: Study,
  summary: ResultSummary,
  finishedAt: string,
): RunRecord => {
  const r = staticResultsOf(summary)
  const limit =
    "maxDisplacement" in study.analysis.criteria ? study.analysis.criteria.maxDisplacement : null
  return {
    finishedAt,
    outcome: summary.verdict.outcome,
    safetyFactor: r?.peaks.safetyFactor.min ?? null,
    target: r?.peaks.safetyFactor.target ?? null,
    displacement: r?.peaks.displacement.value ?? null,
    displacementLimit: limit?.value ?? null,
    weakest: r?.peaks.governing?.region ?? null,
    ...governingBody(staticSummaryOf(summary)),
    massKg: partMassKg(study),
    trust: summary.quality.badge,
    part:
      study.geometry.status === "none"
        ? null
        : {
            file: basename(study.geometry.source.path),
            sha256: study.geometry.source.sha256,
          },
    setup: setupKey(study),
    ...connectionWords(study),
  }
}

const basename = (path: string): string => path.split(/[\\/]/).at(-1) ?? path

/**
 * A run finished: log it. `sameRun` (a mesh study of the last run) replaces the last record
 * instead of adding one, so the diff still reads against the run before it.
 */
export const logRun = (core: Logged, record: RunRecord, sameRun = false): void => {
  const kept = sameRun ? core.runs.slice(0, -1) : core.runs
  core.runs = [...kept, record].slice(-RUN_LOG_LENGTH)
}

/**
 * How `results` differ from the run before them, when they are the last run logged and there is
 * one before it; undefined otherwise (a first run, or results the log does not hold).
 */
export const diffFor = (core: Logged, results: RunResults): VerdictDiff | undefined => {
  const current = core.runs.at(-1)
  const previous = core.runs.at(-2)
  if (current === undefined || previous === undefined) return undefined
  if (current.finishedAt !== results.solved.snapshot.finishedAt) return undefined
  return verdictDiff(previous, current)
}

/** `summary` with the diff of `results` against the run before, when there is one. */
export const withDiff = (
  core: Logged,
  results: RunResults,
  summary: ResultSummary,
): ResultSummary => {
  const diff = diffFor(core, results)
  return diff === undefined ? summary : { ...summary, diff }
}
