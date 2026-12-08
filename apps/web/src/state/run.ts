import {
  percentOf,
  type Author,
  type JobKind,
  type Progress,
  type ResultSummary,
  type RunSnapshot,
  type RunStage,
} from "@loadpath/contracts"
import type { ExecError } from "../protocol/rpc"
import { studyJob } from "../lib/study-jobs"

/** The latest progress a run reported, and when it arrived (ms), for the time-left estimate. */
export interface RunProgress {
  readonly progress: Progress
  readonly at: number
}

/**
 * The Run area's run, as this client saw it. Exactly one of these holds, so a run can't be
 * finished and failing at once, or carry progress after it ended.
 */
export type Run =
  | { readonly state: "idle" }
  | {
      readonly state: "running"
      /** Null until the first progress event: the run was asked for but has not reported yet. */
      readonly progress: RunProgress | null
      /** When this client first saw the run (ms). */
      readonly startedAt: number
      /**
       * Who started it: this client's person until the first progress event, then the author the
       * session's run events name (a person or an agent).
       */
      readonly by: Author
    }
  | { readonly state: "done"; readonly summary: ResultSummary }
  /** The run failed, or was refused (Busy, CheckFailed): the Run area says why. */
  | { readonly state: "failed"; readonly error: ExecError }
  | { readonly state: "cancelled" }

export const IDLE: Run = { state: "idle" }

/** What happens to a run: session events, this client's requests and the person's dismissals. */
export type RunEvent =
  /** This client sent study.run or study.sweep. */
  | { readonly type: "requested"; readonly by: Author; readonly at: number }
  | {
      readonly type: "progress"
      /** Who started the run, as the session's run.progress event names them. */
      readonly author: Author
      readonly progress: Progress
      readonly at: number
    }
  | { readonly type: "finished"; readonly summary: ResultSummary }
  /** The session answered this client's Run from results it already had: no job ran. */
  | { readonly type: "alreadyFresh"; readonly summary: ResultSummary }
  /** The session's job ended (job.ended): after its own events, before its reply. */
  | { readonly type: "jobEnded"; readonly kind: JobKind }
  | { readonly type: "failed"; readonly error: ExecError }
  /**
   * The session refused a command: the run request itself, or a change that hit Busy. While a run
   * is going, its progress already says why a change was refused.
   */
  | { readonly type: "refused"; readonly error: ExecError; readonly runRequest: boolean }
  | { readonly type: "cancelled" }
  /** The person closed the refusal. */
  | { readonly type: "dismissed" }

export function reduceRun(run: Run, e: RunEvent): Run {
  switch (e.type) {
    case "requested":
      // A run already going stays as it is; the session will refuse the second one as Busy.
      return run.state === "running"
        ? run
        : { state: "running", progress: null, startedAt: e.at, by: e.by }
    case "progress": {
      const progress = { progress: e.progress, at: e.at }
      return run.state === "running"
        ? { ...run, progress, by: e.author }
        : { state: "running", progress, startedAt: e.at, by: e.author }
    }
    case "finished":
      return { state: "done", summary: e.summary }
    case "alreadyFresh":
      return run.state === "running" && run.progress === null
        ? { state: "done", summary: e.summary }
        : run
    case "jobEnded":
      // A run, sweep or mesh study whose end this client missed is over; its outcome is in the
      // snapshot.
      return run.state === "running" && studyJob(e.kind) !== null ? IDLE : run
    case "failed":
      return { state: "failed", error: e.error }
    case "refused":
      // A run that is going (it reported progress, or the refusal is not of the request that
      // started it) carries on: its progress says why.
      return run.state === "running" && (run.progress !== null || !e.runRequest)
        ? run
        : { state: "failed", error: e.error }
    case "cancelled":
      return { state: "cancelled" }
    case "dismissed":
      return run.state === "failed" ? IDLE : run
  }
}

/** The running run's latest progress, or null when none is running or it has not reported. */
export const runProgress = (run: Run): RunProgress | null =>
  run.state === "running" ? run.progress : null

/** A job in progress, as every surface shows it (the Run area, the tree's Mesh and Results rows). */
export interface CurrentJob {
  readonly kind: JobKind
  readonly stage: RunStage | null
  /** How far through the whole job, 0–100 (contracts' `percentOf`); 0 before it reports. */
  readonly percent: number
}

/**
 * The one answer to "what is running": the run this client follows, else the snapshot's job. The
 * session says when its job ends (job.ended, which re-reads the snapshot), so the snapshot's job
 * is taken as it is, never second-guessed.
 */
export function currentJob(job: RunSnapshot, run: Run): CurrentJob | null {
  const progress = runProgress(run)
  if (progress !== null)
    return {
      kind: job.state === "busy" ? job.kind : "run",
      stage: progress.progress.stage,
      percent: percentOf(progress.progress),
    }
  if (job.state !== "busy") return null
  const p = job.progress
  return { kind: job.kind, stage: p?.stage ?? null, percent: p === null ? 0 : percentOf(p) }
}
