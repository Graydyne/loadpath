import type {
  Author,
  FollowState,
  JobKind,
  LoadpathError,
  MeshPreviewSnapshot,
  Person,
  ResultsSnapshot,
  Progress,
  RunRecord,
  RunSnapshot,
  SessionEvent,
  StandardsInForce,
  StandardsStamp,
} from "@loadpath/contracts"
import {
  type MarkupBook,
  STALE_CHANGED,
  type Study,
  type Timeline,
  emptyBook,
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
import { type Candidates, NO_CANDIDATES } from "./candidate-list.ts"
import type { AutosaveConfig } from "./autosave.ts"
import type { Failure } from "./diagnostics.ts"
import type { FollowConfig } from "./follow.ts"
import type { KeptRun } from "./last-run.ts"
import type { Privacy } from "./redact.ts"
import type { BlobStore } from "./blobs.ts"
import type { Proposal } from "./proposals.ts"
import type { Mesher, MeshPreview, Renderer, Solved, Solver } from "./services.ts"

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
  /**
   * The tools installed here would solve them the same: solved in this session, or kept by tools
   * that match these (toolsMatch, asked when the study opened). Only then does study.run answer
   * them without solving.
   */
  readonly onTheseTools: boolean
}

/**
 * The run before the last one (compare.ts). `fields: "dropped"` when its result fields were
 * released to save memory: its numbers still compare, its pictures do not.
 */
export interface KeptPrevious {
  readonly results: RunResults
  readonly fields: "kept" | "dropped"
}

/**
 * The last run's results. A run that fails or is cancelled never drops the last good result: it
 * is kept (stale) under "failed", next to the error that ended the run.
 */
export type ResultsState =
  /** `note`: why the results kept with the study were not used, in plain words; null: none. */
  | { readonly state: "none"; readonly note: string | null }
  | { readonly state: "fresh"; readonly results: RunResults }
  | {
      readonly state: "failed"
      readonly error: LoadpathError
      readonly kept: RunResults | null
    }

export const NO_RESULTS: ResultsState = { state: "none", note: null }

/** Why there are no results to read, when the study's kept results could not be used. */
export const resultsNote = (results: ResultsState): string | null =>
  results.state === "none" ? results.note : null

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
  /** Folders besides the study folder that agents may write (`--allow`), while no write limit is set. */
  readonly allowedRoots: readonly string[]
  /** Which folders agents may read and write (paths.ts); absent: no limit beyond the default. */
  readonly agentLimits?: AgentLimits
  /**
   * "any": a script's paths are not checked, for the command line working in its own process,
   * which can already touch every file its user can. Absent: scripts have an agent's limits.
   */
  readonly scriptFiles?: "any"
  /** The bundled samples (contracts SAMPLES): the repo's examples/, or a packaged app's resources/samples. */
  readonly samplesDir: string
  /** Where unsaved changes are copied, debounced, so a crash or quit cannot lose them; null: off. */
  readonly recovery: RecoveryConfig | null
  /**
   * Save the study to its file after every change, giving it a home in the projects folder once it
   * has a part (autosave.ts); absent: only study.save writes it (the CLI, tests, the demo).
   */
  readonly autosave?: AutosaveConfig
  /** What a draft issue must not contain (redact.ts), asked when a draft is made. */
  readonly privacy: () => Privacy
  /**
   * How the part's file is watched (follow.ts), and how often the standards file is looked at
   * again (`checkMs`); absent: follow.ts DEFAULT_FOLLOW.
   */
  readonly follow?: FollowConfig
  /**
   * The company standards file the person chose (the desktop's preferences); absent or null: the
   * first loadpath.standards.json found walking up from the study's folder (standards.ts).
   */
  readonly standardsFile?: string | null
}

/**
 * A company's limits on the files agents and scripts touch. A person's own actions are never
 * limited. Every
 * folder is absolute; paths are compared after links and ".." are resolved.
 */
export interface AgentLimits {
  /** The only folders an agent may read files in; null: any folder. */
  readonly read: readonly string[] | null
  /**
   * The only folders an agent may write files in; null: the study folder, the work folder and
   * `allowedRoots` (the default).
   */
  readonly write: readonly string[] | null
  /** Loadpath's own folders (settings, agent tokens): an agent never reads or writes in them. */
  readonly guarded: readonly string[]
  /** The person's home folder, so messages say "~/Studies"; null when unknown. */
  readonly home: string | null
}

export interface RecoveryConfig {
  /** The recovery folder (the app's userData/recovery, or ~/.loadpath/recovery). */
  readonly dir: string
  /** How long after the last change the copy is written. */
  readonly debounceMs: number
  /** When copies are stamped and the debounce fires: the system's, or a test's manual clock. */
  readonly clock: RecoveryClock
  /**
   * The copies of the sessions open beside this one (a workspace's tabs share one set): never
   * offered as an earlier launch's, since their session is still open.
   */
  readonly siblings?: Set<string>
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

/** The study's file, and who chose it: anyone else may write next to it only if a person did. */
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
/** A mesh made on its own and published, with the `meshKey` of the study it was made for. */
export interface KeptMesh {
  readonly key: string
  readonly preview: MeshPreview
  readonly snapshot: Omit<MeshPreviewSnapshot, "stale">
}

/** The session's side of FollowState: a change keeps the contents' sha256 it was seen with. */
interface Following extends Omit<FollowState, "changed"> {
  readonly changed: (NonNullable<FollowState["changed"]> & { readonly sha256: string }) | null
}

const NOT_FOLLOWING: Following = {
  autoRerun: false,
  by: null,
  watching: null,
  changed: null,
}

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
  /**
   * The good run before the last one, kept so the two can be compared (compare.ts); only one is
   * kept, and an older one is released when a new run lands.
   */
  previous: KeptPrevious | null
  /** Review notes beside the study, never part of it; changed only by markups.ts and files.ts. */
  markups: MarkupBook
  /** The last run kept with the study (last-run.ts): what a rerun's toolchain is compared with. */
  lastRun: KeptRun | null
  /** The study's last runs, newest last (run-log.ts): what the verdict diff reads. */
  runs: readonly RunRecord[]
  /** The design loop's candidates, newest last (candidates.ts): kept while the study has a goal. */
  candidates: Candidates
  /**
   * How the study keeps up with its part's file (follow.ts): automatic re-runs, the file watched,
   * and a change not yet read with the sha256 it was seen with.
   */
  follow: Following
  /** The mesh mesh.generate made, for the study whose `meshKey` is `key` (mesh.ts). */
  mesh: KeptMesh | null
  /** The command that failed last, for a draft issue (diagnostics.ts); set only by `execute`. */
  lastFailure: Failure | null
  paused: boolean
  /** The latest proposal (proposals.ts), and how many the session has made. */
  proposal: Proposal | null
  proposalCount: number
  /** The company standards in force (standards.ts): changed only by `refreshStandards`. */
  standards: StandardsInForce
  /** The standards file the person chose (standards.use); null: found next to the study. */
  standardsChoice: string | null
  /** The standards the study's file was saved under; null for none, or no file. */
  standardsRecorded: StandardsStamp | null
  /** Bumps the snapshot version and drops the cached snapshot. */
  readonly changed: () => void
  /** The snapshot version now. */
  readonly version: () => number
  /** The revision number of a study state (revisions.ts). */
  readonly revision: (study: Study) => number
  /** Push an event to subscribers, and into the command's own `events` when given. */
  readonly emit: (event: SessionEvent, into?: SessionEvent[]) => void
  /** A fresh scratch folder for one step of a job; refused once `endScratch` was called. */
  readonly scratch: (kind: string) => Promise<string>
  /** The session ends and its scratch folder goes: no folder is made in it after this. */
  readonly endScratch: () => void
}

export const makeCore = (
  config: SessionConfig,
  platform: Platform,
  blobs: BlobStore,
  assets: Assets,
  hooks: Pick<Core, "changed" | "emit" | "version" | "revision">,
): Core => {
  let counter = 0
  let ended = false
  return {
    config,
    platform,
    blobs,
    assets,
    timeline: startTimeline(emptyStudy),
    file: { kind: "untitled", saved: emptyStudy },
    job: IDLE,
    results: NO_RESULTS,
    previous: null,
    markups: emptyBook,
    lastRun: null,
    runs: [],
    candidates: NO_CANDIDATES,
    follow: NOT_FOLLOWING,
    mesh: null,
    lastFailure: null,
    paused: false,
    proposal: null,
    proposalCount: 0,
    standards: { state: "none" },
    standardsChoice: config.standardsFile ?? null,
    standardsRecorded: null,
    ...hooks,
    endScratch: () => {
      ended = true
    },
    scratch: async (kind) => {
      // Making it would make the removed scratch folder again, with nothing left to remove it.
      if (ended) throw new Error(`The session has ended, so it makes no ${kind} folder.`)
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

/** The call of a command only a person may send, once that is known (person-only.ts). */
export interface PersonCall extends Call {
  readonly author: Person
}
