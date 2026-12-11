import {
  type Access,
  type Author,
  AuthorSchema,
  type CommandName,
  type CommandResult,
  type LoadpathError,
  NO_SELECTION,
  accessOf,
  type RecoveryOffer,
  type SelectionView,
  type Send,
  type SessionEvent,
  type SessionId,
  SessionIdSchema,
  type StudySnapshot,
  type UserSelection,
  type ViewerReport,
  decodeCommand,
  decodeOrError,
  errorReply,
  loadpathError,
  outcomeOf,
  resolveItemNames,
} from "@loadpath/contracts"
import {
  STALE_STANDARDS,
  buildSnapshot,
  itemLabel,
  nextRedo,
  nextUndo,
  standardsMoved,
} from "@loadpath/study"
import { Clock, Effect, FileSystem, Path, Random, Result } from "effect"
import { type Blob, type BlobStore, Blobs } from "./blobs.ts"
import { Mesher, Renderer, type SessionServices, Solver } from "./services.ts"
import { agentsPaused, createConnections } from "./agents.ts"
import { agentFoldersOf, agentRead, resolveWrite } from "./paths.ts"
import { createAssets } from "./assets.ts"
import { previousSnapshot } from "./compare.ts"
import { dispatch, handlers } from "./handlers.ts"
import { type DiscardWhich, type Recovery, createRecovery } from "./recovery.ts"
import { type Autosave, createAutosave } from "./autosave.ts"
import { type Pictures, drawPictures } from "./projects/picture.ts"
import { type Parked, park, unpark } from "./park.ts"
import { dropMovedProposal, proposalSnapshot } from "./proposals.ts"
import { createRevisions } from "./revisions.ts"
import { createSelection, selectionView } from "./selection.ts"
import { createViewers } from "./view.ts"
import { generatedMesh } from "./mesh.ts"
import { DEFAULT_FOLLOW, type Watcher, createWatcher, followState } from "./follow.ts"
import { designState, withStanding } from "./candidates.ts"
import { diffFor } from "./run-log.ts"
import { stopJob } from "./jobs.ts"
import { type Life, sessionEnded } from "./life.ts"
import { judgedSolver, refreshStandards, standardsSnapshot, watchStandards } from "./standards.ts"
import {
  type FileState,
  type Platform,
  type SessionConfig,
  fileOf,
  keptResults,
  makeCore,
  resultsNote,
  resultsSnapshot,
  runSnapshot,
  savedOf,
} from "./state.ts"

/*
 * The session: one study, its jobs and its subscribers. Commands are decoded at the edge
 * (`execute`), then answered by the handler table (handlers.ts).
 */

export type Listener = (event: SessionEvent) => void

export interface Session {
  /**
   * Decode and run one command. Mutating commands are applied and recorded in history; read and
   * run commands answer from the current study. While an import, open, run or sweep is in
   * progress, commands that would change the study are rejected with code "Busy"; reads still
   * answer.
   */
  readonly execute: (command: unknown, author: unknown) => Promise<CommandResult>
  readonly subscribe: (listener: Listener) => () => void
  /**
   * Every change to the snapshot, whether or not an event says so (a save sends none). Called
   * while the change is made: read the snapshot later, not inside the call.
   */
  readonly watch: (listener: () => void) => () => void
  readonly snapshot: () => StudySnapshot
  /** Binary payloads referenced by the snapshot. */
  readonly blob: (id: string) => Blob | undefined
  /**
   * A client on a live connection (one WebSocket). Agents that send commands through it count as
   * connected (snapshot `agents.connected`) until it closes.
   */
  readonly connect: () => SessionClient
  /** The user's selection in the app, in target words (nothing when no app reported one). */
  readonly selection: () => SelectionView
  /** Recovery copies of unsaved changes (recovery.ts); inert when the host gave no folder. */
  readonly recovery: SessionRecovery
  /**
   * The projects list's pictures of this study (projects/picture.ts); fails while it has no part.
   * Null while a job runs, so a picture never shows a study halfway through an open.
   */
  readonly picture: () => Result.Result<Pictures, LoadpathError> | null
  /** Saving to the study's file after each change; null when the host saves only on study.save. */
  readonly autosave: SessionAutosave | null
  /** Write the study as it is now to `copy`, as a closed tab keeps it (park.ts). */
  readonly park: (copy: string) => Promise<Result.Result<Parked, LoadpathError>>
  /** Open a parked study in place of this one: its file as before, unsaved changes unsaved. */
  readonly unpark: (parked: Parked, author: Author) => Promise<CommandResult>
  /**
   * The absolute path of `path` if `author` may read or write it (an agent only inside its
   * folders, after links and ".." are resolved; paths.ts), else why not.
   */
  readonly agentPath: (
    access: "read" | "write",
    path: string,
    author: Author,
  ) => Promise<Result.Result<string, LoadpathError>>
  /**
   * The session ends: it refuses commands from now on (SessionEnded), its watchers stop, the job in
   * progress (any kind) is stopped and awaited, autosave writes a last change only if the study's
   * file is still there, and recovery copies stop. Nothing writes after this resolves, so the host
   * can remove the scratch folder. Ending again waits for the first end.
   */
  readonly end: () => Promise<void>
  /** Where the session is in its life (life.ts); only `end` moves it on. */
  readonly life: () => Life
}

/** What a host and the app's restore prompt do with recovery copies. */
export interface SessionRecovery {
  readonly offer: () => Promise<RecoveryOffer | null>
  /** Replace the study with the offered copy; it opens with unsaved changes. */
  readonly restore: () => Promise<CommandResult>
  /** "offered": the earlier launches' copies; "own": this session's (Don't Save). */
  readonly discard: (which: DiscardWhich) => Promise<void>
  /** Write or delete this session's copy now instead of after the debounce; call before exiting. */
  readonly flush: () => Promise<void>
  /** The session ends: nothing is written after this resolves (a pending copy is dropped). */
  readonly stop: () => Promise<void>
}

/** What the workspace asks of autosave: a home with a chosen name, and moving the file. */
type SessionAutosave = Pick<Autosave, "flush" | "relocate">

export interface SessionClient {
  /** Same as Session.execute, and the author is remembered as on this connection. */
  readonly execute: (command: unknown, author: unknown) => Promise<CommandResult>
  /** The app on this connection reports the user's selection; it lasts until the connection closes. */
  readonly select: (selection: UserSelection) => SelectionView
  /**
   * The app on this connection shows a viewport; `cameraTouched` when its user just moved the
   * camera, which view.focus then leaves alone for a few seconds. Lasts until the connection closes.
   */
  readonly viewer: (report: ViewerReport) => void
  /** The connection closed: its agents (and its selection) no longer count. */
  readonly close: () => void
}

export const DEFAULT_SWEEP_LIMIT = 25

/**
 * After which commands the standards file is looked at again: every one that changes the study,
 * moves it, runs it or writes a file, and study.check, so an edited file shows in the snapshot
 * and the next check. Never before a command: waiting there would let a later command overtake
 * it. A run also looks again as it starts (judgedSolver), once its job holds the session.
 */
const LOOK_AGAIN: ReadonlySet<Access> = new Set(["setup", "replace", "job", "file"])
const looksAgainAfter = (cmd: CommandName): boolean =>
  cmd === "study.check" || LOOK_AGAIN.has(accessOf(cmd))

const noRecovery = (): LoadpathError =>
  loadpathError(
    "RecoveryRefused",
    "This session keeps no recovery copies, so there is nothing to restore.",
    "Nothing to do: restore unsaved changes in the app or `loadpath serve` that made them.",
  )

/** A command's error reply: the error with its retry disposition, as every surface sends it. */
const refused = (error: LoadpathError): CommandResult => ({ ok: false, error: errorReply(error) })

/**
 * A session on the host's services. `config` holds absolute folders; the host resolves them (and
 * picks a scratch folder) at its edge.
 */
export const makeSession = Effect.fn("Session.make")(function* (config: SessionConfig) {
  const blobs = yield* Blobs
  const clock = yield* Clock.Clock
  // A restarted host is a new session: clients compare versions only within one (snapshotOrder).
  const id = `${(yield* Random.nextInt).toString(36)}${(yield* Random.nextInt).toString(36)}`
  const platform = {
    files: yield* FileSystem.FileSystem,
    path: yield* Path.Path,
    mesher: yield* Mesher,
    solver: yield* Solver,
    renderer: yield* Renderer,
    now: () => new Date(clock.currentTimeMillisUnsafe()).toISOString(),
  }
  return sessionOn(config, platform, blobs, SessionIdSchema.make(id))
}) satisfies (config: SessionConfig) => Effect.Effect<Session, never, SessionServices>

const sessionOn = (
  config: SessionConfig,
  platform: Platform,
  blobs: BlobStore,
  session: SessionId,
): Session => {
  const listeners = new Set<Listener>()
  const watchers = new Set<() => void>()
  let version = 0
  let cached: StudySnapshot | null = null
  let recovery: Recovery | null = null
  let autosave: Autosave | null = null
  let watcher: Watcher | null = null
  let life:
    | { readonly state: "live" }
    | { readonly state: "ending" | "ended"; readonly done: Promise<void> } = { state: "live" }
  const revisionOf = createRevisions()
  const savedRevisionOf = (file: FileState): number | null => {
    const saved = savedOf(file)
    return saved === null ? null : revisionOf(saved)
  }
  // Every result is judged against the company standards in force (standards.ts).
  const judging = {
    ...platform,
    solver: judgedSolver(platform.solver, {
      now: () => core.standards,
      fresh: async () => {
        await refreshStandards(core)
        return core.standards
      },
    }),
  }
  const core = makeCore(config, judging, blobs, createAssets(blobs), {
    changed: () => {
      version += 1
      cached = null
      recovery?.schedule()
      autosave?.schedule()
      // Any change to the setup drops a pending proposal made on the study before it.
      dropMovedProposal(core)
      // A new part (or the same part read again) changes which file is watched and what waits.
      watcher?.sync()
      for (const w of watchers) w()
    },
    version: () => version,
    revision: (study) => revisionOf(study),
    emit: (event, into) => {
      into?.push(event)
      for (const listener of listeners) {
        try {
          listener(event)
        } catch (error) {
          console.error("Session listener threw:", error)
        }
      }
    },
  })
  recovery = config.recovery === null ? null : createRecovery(core, config.recovery)
  autosave = config.autosave === undefined ? null : createAutosave(core, config.autosave)
  const connections = createConnections(core)
  const selected = createSelection()
  const selection = (): SelectionView =>
    selectionView(core.timeline.present, selected.current() ?? NO_SELECTION)
  const viewers = createViewers()
  const table = handlers(core, connections, viewers)
  watcher = createWatcher(core, config.follow ?? DEFAULT_FOLLOW, (author) =>
    execute({ cmd: "study.run", reimport: true }, author),
  )
  // The standards above the study folder (or the chosen file) apply from the start, and a file
  // the person edits, adds or removes applies within a check, with no command in between.
  const stopStandards = watchStandards(core, (config.follow ?? DEFAULT_FOLLOW).checkMs)

  /** Everything that runs or writes on its own stops, the job first, then the writers. */
  const stopAll = async () => {
    core.endScratch()
    stopStandards()
    await watcher?.stop()
    await stopJob(core)
    await autosave?.stop()
    await recovery?.stop()
  }

  const execute = async (
    input: unknown,
    authorInput: unknown,
    client?: number,
  ): Promise<CommandResult> => {
    if (life.state !== "live") return refused(sessionEnded())
    const author = decodeOrError(AuthorSchema, authorInput, {
      what: "author",
      code: "InvalidAuthor",
      example: { kind: "human", name: "Maya" },
    })
    if (Result.isFailure(author)) return refused(author.failure)
    const agent = author.success.kind === "agent" ? author.success.name : null
    if (client !== undefined && agent !== null) connections.seen(client, agent)
    if (core.paused && agent !== null) return refused(agentsPaused())
    // An item's name goes wherever its id goes; the command is decoded, and kept, with the id.
    const items = core.timeline.present.items.map((i) => ({ id: i.id, name: itemLabel(i) }))
    const command = Result.flatMap(resolveItemNames(input, items), decodeCommand)
    if (Result.isFailure(command)) return refused(command.failure)
    const events: SessionEvent[] = []
    const cmd = command.success.cmd
    const outcome = await dispatch(table, core, command.success, { author: author.success, events })
    if (looksAgainAfter(cmd)) await refreshStandards(core)
    // The change is on disk before the reply: a crash after it loses nothing.
    await autosave?.flush()
    if (Result.isSuccess(outcome)) return { ok: true, value: outcome.success, events }
    // A draft issue reports the last failure; drafting one is not a failure worth reporting.
    if (command.success.cmd !== "diagnostics.report")
      core.lastFailure = { command: input, error: outcome.failure }
    return refused(outcome.failure)
  }

  const snapshot = (): StudySnapshot => {
    if (cached !== null) return cached
    const study = core.timeline.present
    const previousResults = previousSnapshot(core, keptResults(core.results))
    const built = buildSnapshot({
      session,
      version,
      revision: revisionOf(study),
      savedRevision: savedRevisionOf(core.file),
      study,
      file: fileOf(core.file)?.path ?? null,
      tessellation: core.assets.of(study)?.ref ?? null,
      undoNext: nextUndo(core.timeline),
      redoNext: nextRedo(core.timeline),
      run: runSnapshot(core.job),
      results: resultsSnapshot(core.results, study),
      lastGlobalSize: keptResults(core.results)?.solved.summary.mesh.size ?? null,
      generatedMesh: generatedMesh(core),
      sweepLimit: core.config.sweepLimit,
      agents: connections.state(),
      agentFolders: agentFoldersOf(core),
      markups: core.markups,
      proposal: core.proposal === null ? null : proposalSnapshot(core, core.proposal),
      standards: standardsSnapshot(core),
    })
    const note = resultsNote(core.results)
    // The results say how their verdict differs from the run before (run-log.ts), and where
    // they stand against the design goal (candidates.ts).
    const kept = keptResults(core.results)
    const diff = kept === null ? undefined : diffFor(core, kept)
    const design = designState(core, study)
    // Results judged against other standards than those in force now are out of date.
    const shown =
      built.results !== null &&
      !built.results.stale &&
      standardsMoved(built.results.summary, core.standards)
        ? { ...built.results, stale: true, staleReason: STALE_STANDARDS }
        : built.results
    cached = {
      ...built,
      results:
        shown === null || kept === null
          ? shown
          : {
              ...shown,
              summary: withStanding(
                core,
                kept,
                diff === undefined ? shown.summary : { ...shown.summary, diff },
              ),
            },
      follow: followState(core),
      ...(design === null ? {} : { design }),
      ...(previousResults === null ? {} : { previousResults }),
      ...(note === null ? {} : { resultsNote: note }),
    }
    return cached
  }

  return {
    execute: (command, author) => execute(command, author),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    watch: (listener) => {
      watchers.add(listener)
      return () => watchers.delete(listener)
    },
    snapshot,
    blob: (id) => blobs.get(id),
    selection,
    picture: () =>
      core.job.state === "busy" || core.timeline.present.geometry.status !== "loaded"
        ? null
        : drawPictures(core),
    autosave: autosave === null ? null : { flush: autosave.flush, relocate: autosave.relocate },
    park: (copy) => park(core, copy),
    agentPath: (access, path, author) =>
      access === "read" ? agentRead(core, path, author) : resolveWrite(core, path, author),
    unpark: async (parked, author) => {
      const events: SessionEvent[] = []
      const outcome = await unpark(core, parked, author, events)
      return Result.isSuccess(outcome)
        ? { ok: true, value: outcome.success, events }
        : refused(outcome.failure)
    },
    recovery: {
      offer: async () => (recovery === null ? null : recovery.offer()),
      restore: async () => {
        if (recovery === null) return refused(noRecovery())
        const events: SessionEvent[] = []
        const outcome = await recovery.restore(events)
        return Result.isSuccess(outcome)
          ? { ok: true, value: outcome.success, events }
          : refused(outcome.failure)
      },
      discard: async (which) => recovery?.discard(which),
      flush: async () => recovery?.flush(),
      stop: async () => recovery?.stop(),
    },
    end: () => {
      if (life.state !== "live") return life.done
      const done = stopAll().then(() => {
        life = { state: "ended", done }
      })
      life = { state: "ending", done }
      return done
    },
    life: () => life.state,
    connect: () => {
      const id = connections.open()
      return {
        execute: (command, author) => execute(command, author, id),
        select: (next) => {
          selected.set(id, next)
          return selection()
        },
        viewer: (report) => viewers.report(id, report, Date.parse(platform.now())),
        close: () => {
          viewers.drop(id)
          selected.drop(id)
          connections.close(id)
        },
      }
    },
  }
}

/** The in-process transport for `commandClient`: commands go straight to `session`. */
export const sessionSend =
  (session: Session): Send =>
  async (command, author) =>
    outcomeOf(await session.execute(command, author))
