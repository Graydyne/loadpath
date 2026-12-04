import type {
  Author,
  JobKind,
  LoadpathError,
  ResultsSnapshot,
  Progress,
  RunSnapshot,
  SessionEvent,
} from "@loadpath/contracts"
import {
  STALE_CHANGED,
  type Study,
  type Timeline,
  emptyStudy,
  startTimeline,
} from "@loadpath/study"
import {
  type Context,
  type Deferred,
  Effect,
  type Fiber,
  type FileSystem,
  type Path,
  type Result,
} from "effect"
import type { Assets } from "./assets.ts"
import type { BlobStore } from "./blobs.ts"
import type { Mesher, Renderer, Solved, Solver } from "./services.ts"

/*
 * The session's state, in one place, as unions rather than nullable fields: a job is idle or
 * running (with its fiber), and results are none, fresh or failed (keeping the last good ones).
 * Every module of the session reads and writes it through `Core`.
 */

export type Outcome<A = unknown> = Result.Result<A, LoadpathError>

/** A long job in progress: the forked fiber doing it and the Deferred its callers await. */
export interface Running {
  readonly state: "busy"
  readonly kind: JobKind
  /** What was asked ("" for a run, the sweep's arguments): an identical request attaches. */
  readonly key: string
  /** Null until the job reports progress. */
  readonly progress: Progress | null
  readonly startedAt: string
  readonly fiber: Fiber.Fiber<unknown, unknown>
  readonly done: Deferred.Deferred<Outcome>
  /** Who cancelled it; set by study.cancel just before the fiber is interrupted. */
  readonly cancelledBy: Author | null
}

export type JobState = { readonly state: "idle" } | Running

export const IDLE: JobState = { state: "idle" }

/** A finished run: the study exactly as it was solved, and its published results. */
export interface RunResults {
  /** Results are stale once the present study is a different one. */
  readonly study: Study
  readonly solved: Solved
}

/**
 * The last run's results. A run that fails or is cancelled never drops the last good result: it
 * is kept (stale) under "failed", next to the error that ended the run.
 */
export type ResultsState =
  | { readonly state: "none" }
  | { readonly state: "fresh"; readonly results: RunResults }
  | {
      readonly state: "failed"
      readonly error: LoadpathError
      readonly kept: RunResults | null
    }

export const NO_RESULTS: ResultsState = { state: "none" }

/** The results a read may use: the last good ones, whatever happened after them. */
export const keptResults = (results: ResultsState): RunResults | null =>
  results.state === "fresh" ? results.results : results.state === "failed" ? results.kept : null

/** The state after a run ended with `error`: the last good results stay, marked by the error. */
export const failedRun = (results: ResultsState, error: LoadpathError): ResultsState => ({
  state: "failed",
  error,
  kept: keptResults(results),
})

const runNote = (error: LoadpathError): string =>
  error._tag === "RunCancelled" ? "Last run was cancelled." : `Last run failed: ${error.message}`

/** The kept results as the snapshot shows them, stale (with the reason) when they may not fit. */
export const resultsSnapshot = (results: ResultsState, study: Study): ResultsSnapshot | null => {
  const kept = keptResults(results)
  if (kept === null) return null
  const reason =
    results.state === "failed"
      ? runNote(results.error)
      : kept.study === study
        ? null
        : STALE_CHANGED
  return { ...kept.solved.snapshot, stale: reason !== null, staleReason: reason }
}

export const runSnapshot = (job: JobState): RunSnapshot =>
  job.state === "idle"
    ? job
    : { state: "busy", kind: job.kind, progress: job.progress, startedAt: job.startedAt }

export interface SessionConfig {
  readonly workDir: string
  readonly scratchDir: string
  readonly sweepLimit: number
  /** Folders besides the study folder that agents may read and write. */
  readonly allowedRoots: readonly string[]
  /** Where unsaved changes are copied, debounced, so a crash or quit cannot lose them; null: off. */
  readonly recovery: RecoveryConfig | null
}

export interface RecoveryConfig {
  /** The recovery folder (the app's userData/recovery, or ~/.loadpath/recovery). */
  readonly dir: string
  /** How long after the last change the copy is written. */
  readonly debounceMs: number
  /** When copies are stamped and the debounce fires: the system's, or a test's manual clock. */
  readonly clock: RecoveryClock
}

export interface RecoveryClock {
  /** Milliseconds since the epoch. */
  readonly now: () => number
  /** Runs `fire` after `ms` (a manual clock may await what it returns); the result cancels it. */
  readonly after: (ms: number, fire: () => unknown) => () => void
}

/** The host's services, taken from the session's layers once when it is made. */
export interface Platform {
  readonly files: FileSystem.FileSystem
  readonly path: Path.Path
  readonly mesher: Context.Service.Shape<typeof Mesher>
  readonly solver: Context.Service.Shape<typeof Solver>
  readonly renderer: Context.Service.Shape<typeof Renderer>
  /** The time now, from the session's Clock, as an ISO string. */
  readonly now: () => string
}

/** The study's file, and who chose it: an agent may write next to it only if a person did. */
export interface StudyFile {
  readonly path: string
  readonly chosenBy: Author["kind"]
}

/**
 * What the study's file holds, as one value: the file and the study written to it change together
 * or not at all. `saved` is always a study that was serialized (or read), never "whatever is
 * present now", so a change that lands while a save is in flight stays unsaved.
 */
export type FileState =
  /** No file yet: the empty study the session starts with is what "saved" means. */
  | { readonly kind: "untitled"; readonly saved: Study }
  | { readonly kind: "file"; readonly file: StudyFile; readonly saved: Study }
  /** Restored unsaved changes: no study in history matches a file. */
  | { readonly kind: "restored"; readonly file: StudyFile | null }

export type FileEvent =
  /** `study` is the study that was serialized into `file`, captured before the write. */
  | { readonly type: "saved"; readonly file: StudyFile; readonly study: Study }
  | { readonly type: "opened"; readonly file: StudyFile; readonly study: Study }
  | { readonly type: "restored"; readonly file: StudyFile | null }

export const reduceFile = (_state: FileState, event: FileEvent): FileState =>
  event.type === "restored"
    ? { kind: "restored", file: event.file }
    : { kind: "file", file: event.file, saved: event.study }

export const fileOf = (state: FileState): StudyFile | null =>
  state.kind === "untitled" ? null : state.file

export const savedOf = (state: FileState): Study | null =>
  state.kind === "restored" ? null : state.saved

/** Everything the session's modules share. Mutable fields change only through these modules. */
export interface Core {
  readonly config: SessionConfig
  readonly platform: Platform
  readonly blobs: BlobStore
  readonly assets: Assets
  timeline: Timeline
  /** The study's file and the study it holds; changes only through `reduceFile`. */
  file: FileState
  job: JobState
  results: ResultsState
  paused: boolean
  /** Bumps the snapshot version and drops the cached snapshot. */
  readonly changed: () => void
  /** Push an event to subscribers, and into the command's own `events` when given. */
  readonly emit: (event: SessionEvent, into?: SessionEvent[]) => void
  /** A fresh scratch folder for one step of a job. */
  readonly scratch: (kind: string) => Promise<string>
}

export const makeCore = (
  config: SessionConfig,
  platform: Platform,
  blobs: BlobStore,
  assets: Assets,
  hooks: Pick<Core, "changed" | "emit">,
): Core => {
  let counter = 0
  return {
    config,
    platform,
    blobs,
    assets,
    timeline: startTimeline(emptyStudy),
    file: { kind: "untitled", saved: emptyStudy },
    job: IDLE,
    results: NO_RESULTS,
    paused: false,
    ...hooks,
    scratch: async (kind) => {
      counter += 1
      const dir = platform.path.join(config.scratchDir, `${kind}-${counter}`)
      await Effect.runPromise(
        platform.files.makeDirectory(dir, { recursive: true }).pipe(Effect.orDie),
      )
      return dir
    },
  }
}

/** Run a service's effect to its outcome; aborting `signal` interrupts it. */
export const attempt = <A>(
  effect: Effect.Effect<A, LoadpathError>,
  signal?: AbortSignal,
): Promise<Outcome<A>> =>
  Effect.runPromise(Effect.result(effect), signal === undefined ? undefined : { signal })

/** UTF-8 bytes of a text, as written to a file. */
export const byteLength = (text: string): number => new TextEncoder().encode(text).byteLength

/** What every handler gets besides its command: who sent it and where its events go. */
export interface Call {
  readonly author: Author
  readonly events: SessionEvent[]
}
