import { mkdtempSync } from "node:fs"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { dirname, isAbsolute, join, relative, resolve } from "node:path"
import {
  type AgentsState,
  type Applied,
  type Author,
  type ConnectedAgent,
  type FaceId,
  type GeometryQueryResult,
  type HistoryRedo,
  type HistoryUndo,
  type LookCommandName,
  type Vec3,
  AuthorSchema,
  type Command,
  type CommandName,
  type CommandResult,
  type CommandValue,
  type HistoryMove,
  type Imported,
  type ItemId,
  type JobKind,
  type Opened,
  type ProbeResult,
  type Problem,
  type ResultSummary,
  type ResultsSnapshot,
  type ReportResult,
  type Saved,
  type SweepResult,
  type SweepRow,
  type GeometryImport,
  type LoadpathError,
  type MutatingCommand,
  type ReportExport,
  type ResultsRender,
  type SessionEvent,
  type StudyOpen,
  type StudySave,
  type StudySweep,
  decodeCommand,
  decodeOrError,
  isMutating,
  loadpathError,
  errorReply,
} from "@loadpath/contracts"
import {
  type HistoryMove as TimelineMove,
  type Study,
  type Timeline,
  applyCommand,
  attachGeometry,
  checkStudy,
  commit,
  describeEntry,
  emptyStudy,
  hasErrors,
  importGeometry,
  parseStudy,
  queryGeometry,
  redoMove,
  serializeStudy,
  startTimeline,
  undoMove,
} from "@loadpath/study"
import { Result } from "effect"
import { type Blob, type BlobStore, createBlobStore } from "./blobs.ts"
import { type PackedTessellation, importStep } from "./geometry.ts"
import { buildReport } from "@loadpath/report"
import { reportInput } from "./report.ts"
import { readyStudy } from "./pipeline/request.ts"
import { type Analysis, type RunStage, runAnalysis } from "./pipeline/run.ts"
import {
  type RunResults,
  probe,
  publishResults,
  render,
  renderAnswer,
  renderInput,
  staleError,
} from "./results.ts"
import {
  type RunSnapshot,
  type StudySnapshot,
  type TessellationRef,
  buildSnapshot,
  historySnapshot,
} from "./snapshot.ts"

export type Listener = (event: SessionEvent) => void

/** Paths to native tools; when given they override the LOADPATH_* environment variables. */
export interface ToolPaths {
  readonly ccx?: string
  readonly python?: string
  readonly gmsh?: string
  /**
   * The folder holding the mesher's Python helpers (import_step.py, mesh_step.py). Set it when
   * they are not next to the mesher's code, e.g. unpacked from an Electron asar archive; default:
   * the mesher's own python/ folder. Sets LOADPATH_GMSH_HELPERS.
   */
  readonly gmshHelpers?: string
}

export interface SessionOptions {
  /** The study folder: relative geometry and study paths resolve against it. */
  readonly workDir: string
  readonly tools?: ToolPaths
  /** Where meshes and solver decks go; default: a fresh folder in the OS temp dir. */
  readonly scratchDir?: string
  /** Largest study.sweep accepted (guardrail against runaway agent sweeps). Default 25. */
  readonly sweepLimit?: number
}

export interface Session {
  /**
   * Decode and run one command. Mutating commands are applied and recorded in history; read and
   * run commands answer from the current study. While an import, open, run or sweep is in
   * progress, commands that would change the study are rejected with code "Busy"; reads still
   * answer.
   */
  readonly execute: (command: unknown, author: unknown) => Promise<CommandResult>
  readonly subscribe: (listener: Listener) => () => void
  readonly snapshot: () => StudySnapshot
  /** Binary payloads referenced by the snapshot. */
  readonly blob: (id: string) => Blob | undefined
  /**
   * A client on a live connection (one WebSocket). Agents that send commands through it count as
   * connected (snapshot `agents.connected`) until it closes.
   */
  readonly connect: () => SessionClient
}

export interface SessionClient {
  /** Same as Session.execute, and the author is remembered as on this connection. */
  readonly execute: (command: unknown, author: unknown) => Promise<CommandResult>
  /** The connection closed: its agents no longer count as connected. */
  readonly close: () => void
}

export const DEFAULT_SWEEP_LIMIT = 25

type Outcome<A = unknown> = Result.Result<A, LoadpathError>

/**
 * A command's answer, tied to the value schema @loadpath/contracts publishes for it: returning a
 * shape that schema does not describe is a compile error, so clients can decode every answer.
 */
type Answer<K extends CommandName> = Outcome<CommandValue<K>> | Promise<Outcome<CommandValue<K>>>
const answer = <K extends CommandName>(_cmd: K, outcome: Answer<K>): Answer<K> => outcome

interface GeometryAsset {
  readonly stepPath: string
  readonly tessellation: PackedTessellation
  readonly ref: TessellationRef
}

/** Commands that do not change the study: they answer even while a long job runs. */
const READS_DURING_JOB = new Set<Command["cmd"]>([
  "geometry.query",
  "study.check",
  "results.summary",
  "results.probe",
  "results.render",
  "study.save",
  "agents.pause",
  "study.cancel",
])

/** Jobs study.cancel can stop: the ones that mesh and solve. */
type CancellableKind = "run" | "sweep"

const nothingToCancel = (job: JobKind | null): LoadpathError =>
  loadpathError(
    "NothingToCancel",
    job === null
      ? "No run or sweep is in progress, so there is nothing to cancel."
      : `The ${job} in progress cannot be cancelled; only a run or a sweep can.`,
    "Nothing to do: the study is not solving. Tell the user if they expected a run.",
  )

const runCancelled = (kind: CancellableKind, by: Author | null): LoadpathError =>
  loadpathError(
    "RunCancelled",
    `The ${kind} was cancelled${by === null ? "" : ` by ${by.name}`}; the study and its last results are as they were.`,
    "Do not run it again on your own: ask the user whether to run it again.",
  )

const applyToolPaths = (tools: ToolPaths | undefined) => {
  if (tools?.ccx !== undefined) process.env["LOADPATH_CCX"] = tools.ccx
  if (tools?.python !== undefined) process.env["LOADPATH_PYTHON"] = tools.python
  if (tools?.gmsh !== undefined) process.env["LOADPATH_GMSH"] = tools.gmsh
  if (tools?.gmshHelpers !== undefined) process.env["LOADPATH_GMSH_HELPERS"] = tools.gmshHelpers
}

const agentsPaused = (): LoadpathError =>
  loadpathError(
    "AgentsPaused",
    "The user has paused agents in Loadpath, so this command was not run.",
    "Stop and wait: tell the user what you were about to do, and ask the user to resume agents in the app when they are ready. Do not retry in a loop.",
  )

const notForAgents = (): LoadpathError =>
  loadpathError(
    "InvalidCommand",
    "Only a person can pause or resume agents.",
    "Ask the user to pause or resume agents in the Loadpath app.",
  )

/** When an agent was first seen on a connection: the time, and its arrival order (never ties). */
interface Seen {
  readonly at: string
  readonly order: number
}

/** How far a history.undo or history.redo moves. */
const moveOf = (command: HistoryUndo | HistoryRedo): TimelineMove =>
  command.to === undefined ? { steps: command.steps ?? 1 } : { to: command.to }

/** How a client that did not start the job learns it has ended; one sentence per kind. */
const HOW_TO_WAIT: Readonly<Record<JobKind, string>> = {
  run: "wait for the run.finished or run.failed event, or send results.summary, which waits for the run and then answers with its result",
  sweep: 'wait for the study.sweep answer, or until the study snapshot shows run.state "idle"',
  import: "wait for the geometry.changed event",
  open: 'wait for the study.changed event with reason "open"',
  report: 'wait until the study snapshot shows run.state "idle"',
}

const busyError = (job: Extract<RunSnapshot, { state: "busy" }>): LoadpathError =>
  loadpathError(
    "Busy",
    `A ${job.kind} is in progress${job.stage === null ? "" : ` (${job.stage}, ${Math.round(job.pct)}%)`}, so the study cannot change now.`,
    `To know when it has finished, ${HOW_TO_WAIT[job.kind]}; then send the command again. Read commands (geometry.query, study.check, results.summary, results.probe, results.render, study.save) still answer meanwhile.`,
  )

const applied = (entry: Study["history"][number], created: readonly ItemId[]): Applied => ({
  entry: historySnapshot(entry),
  sentence: describeEntry(entry),
  created,
})

/** Where a look command looked: the faces it involved and the probed point. */
/** A command's error reply: the error with its retry disposition, as every surface sends it. */
const refused = (error: LoadpathError): CommandResult => ({ ok: false, error: errorReply(error) })

const nowhere = () => ({ faces: [] })
const queryFaces = (r: GeometryQueryResult, targeted: boolean) => ({
  faces: targeted ? r.matches.flatMap((m) => m.faces) : [],
})
const problemFaces = (problems: readonly Problem[]) => ({
  faces: problems.flatMap((p) => p.faces ?? []),
})
const probeWhere = (p: ProbeResult) => ("at" in p ? { faces: [], at: p.at } : { faces: p.faces })

export const createSession = (options: SessionOptions): Session => {
  applyToolPaths(options.tools)
  const workDir = resolve(options.workDir)
  const scratchDir = options.scratchDir ?? mkdtempSync(join(tmpdir(), "loadpath-session-"))
  const sweepLimit = options.sweepLimit ?? DEFAULT_SWEEP_LIMIT
  const blobs: BlobStore = createBlobStore()
  const listeners = new Set<Listener>()

  let timeline: Timeline = startTimeline(emptyStudy)
  let studyFile: string | null = null
  let job: Extract<RunSnapshot, { state: "busy" }> | null = null
  /** Settles when the current job ends; results.summary waits on it during a run. */
  let jobDone: Promise<unknown> | null = null
  let results: RunResults | null = null
  let version = 0
  let cached: StudySnapshot | null = null
  let jobCounter = 0
  let paused = false
  /** The running run or sweep, which study.cancel aborts; null when none. */
  let cancellable: {
    readonly kind: CancellableKind
    readonly controller: AbortController
    by: Author | null
  } | null = null
  /**
   * Why the kept results may not describe the study although it did not change: a later run
   * failed or was cancelled. Cleared by a successful run or a new study.
   */
  let lastRunNote: string | null = null
  /** Per live connection: the agents seen on it and when each was first seen. */
  const clients = new Map<number, Map<string, Seen>>()
  /** Arrival order of agents on connections: orders the list where timestamps tie. */
  let seenCounter = 0
  let clientCounter = 0
  /** Imported geometry by sha256, so undo/redo and re-imports find their tessellation. */
  const geometries = new Map<string, GeometryAsset>()

  const changed = () => {
    version += 1
    cached = null
  }

  const emit = (event: SessionEvent, into?: SessionEvent[]) => {
    into?.push(event)
    for (const listener of listeners) {
      try {
        listener(event)
      } catch (error) {
        console.error("Session listener threw:", error)
      }
    }
  }

  const present = (): Study => timeline.present
  const studyDir = (): string => (studyFile === null ? workDir : dirname(studyFile))
  const resolvePath = (path: string): string =>
    isAbsolute(path) ? path : resolve(studyDir(), path)

  const assetFor = (study: Study): GeometryAsset | undefined =>
    study.geometry.status === "loaded" ? geometries.get(study.geometry.source.sha256) : undefined

  const storeGeometry = (sha: string, stepPath: string, tessellation: PackedTessellation) => {
    const ids = blobs.publish(`geometry-${sha.slice(0, 12)}`, {
      positions: { array: tessellation.positions, itemSize: 3 },
      normals: { array: tessellation.normals, itemSize: 3 },
      indices: { array: tessellation.indices, itemSize: 3 },
      faceIds: { array: tessellation.faceIds, itemSize: 1 },
    })
    geometries.set(sha, {
      stepPath,
      tessellation,
      ref: {
        ...ids,
        vertices: tessellation.positions.length / 3,
        triangles: tessellation.indices.length / 3,
      },
    })
  }

  /** Run `work` as the session's one long job; reject if another is running. */
  const exclusive = async <A>(
    kind: JobKind,
    work: () => Promise<Outcome<A>>,
  ): Promise<Outcome<A>> => {
    if (job !== null) return Result.fail(busyError(job))
    job = { state: "busy", kind, stage: null, pct: 0, startedAt: new Date().toISOString() }
    changed()
    const running = work()
    jobDone = running
    try {
      return await running
    } finally {
      job = null
      jobDone = null
      changed()
    }
  }

  const progress = (stage: RunStage, pct: number, events: SessionEvent[]) => {
    if (job !== null) job = { ...job, stage, pct }
    changed()
    emit({ type: "run.progress", stage, pct }, events)
  }

  const scratch = async (kind: string): Promise<string> => {
    jobCounter += 1
    const dir = join(scratchDir, `${kind}-${jobCounter}`)
    await mkdir(dir, { recursive: true })
    return dir
  }

  // -------------------------------------------------------------------------------------------
  // Mutating commands

  const mutate = (
    command: Exclude<MutatingCommand, GeometryImport>,
    author: Author,
    events: SessionEvent[],
  ): Outcome<Applied> =>
    Result.map(applyCommand(present(), command, author), ({ study, entry, created }) => {
      timeline = commit(timeline, study)
      changed()
      emit({ type: "command.applied", entry }, events)
      return applied(entry, created)
    })

  const importCommand = (command: GeometryImport, author: Author, events: SessionEvent[]) =>
    exclusive("import", async (): Promise<Outcome<Imported>> => {
      const stepPath = resolvePath(command.path)
      const imported = await importStep(stepPath, await scratch("import"))
      if (Result.isFailure(imported)) return Result.fail(imported.failure)
      const { index, tessellation } = imported.success
      storeGeometry(index.source.sha256, stepPath, tessellation)
      const next = importGeometry(present(), command, index, author)
      timeline = commit(timeline, next.study)
      changed()
      emit({ type: "command.applied", entry: next.entry }, events)
      emit({ type: "geometry.changed" }, events)
      const report = next.report
      if (report.matched.length + report.ambiguous.length + report.lost.length > 0) {
        emit({ type: "selection.rematched", report }, events)
      }
      return Result.succeed({
        ...applied(next.entry, []),
        faces: index.faces.length,
        features:
          next.study.geometry.status === "loaded"
            ? next.study.geometry.geometry.features.length
            : 0,
        rematch: report,
      })
    })

  // -------------------------------------------------------------------------------------------
  // Run

  /**
   * Run `work` so study.cancel can stop it: on cancel its signal aborts (the mesher and solver
   * kill their processes), the scratch folders it made are removed, run.cancelled is emitted and
   * the outcome is RunCancelled. Called inside `exclusive`.
   */
  const cancellably = async <A>(
    kind: CancellableKind,
    events: SessionEvent[],
    work: (signal: AbortSignal, jobDir: () => Promise<string>) => Promise<Outcome<A>>,
  ): Promise<Outcome<A>> => {
    const handle: NonNullable<typeof cancellable> = {
      kind,
      controller: new AbortController(),
      by: null,
    }
    const dirs: string[] = []
    const jobDir = async () => {
      const dir = await scratch(kind)
      dirs.push(dir)
      return dir
    }
    cancellable = handle
    let outcome: Outcome<A> | null = null
    try {
      outcome = await work(handle.controller.signal, jobDir)
    } catch (error) {
      // An aborted mesher or solver may reject instead of returning; anything else is a bug.
      if (handle.by === null) throw error
    } finally {
      cancellable = null
    }
    const by = handle.by
    if (by === null && outcome !== null) return outcome
    await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })))
    if (kind === "run") lastRunNote = "Last run was cancelled."
    if (by !== null) emit({ type: "run.cancelled", kind, by }, events)
    return Result.fail(runCancelled(kind, by))
  }

  const cancelCommand = (author: Author): Outcome<CommandValue<"study.cancel">> => {
    if (cancellable === null) return Result.fail(nothingToCancel(job?.kind ?? null))
    cancellable.by = author
    cancellable.controller.abort()
    return Result.succeed({ cancelled: cancellable.kind })
  }

  /** Check, then analyse `study`. Errors: check problems, mesher or solver failures. */
  const analyse = async (
    study: Study,
    onProgress: (stage: RunStage, pct: number) => void,
    signal: AbortSignal,
    jobDir: () => Promise<string>,
  ): Promise<Result.Result<Analysis, LoadpathError>> => {
    const problems = checkStudy(study)
    const ready = readyStudy(study)
    if (hasErrors(problems) || ready === null) {
      const errors = problems.filter((p) => p.severity === "error")
      return Result.fail(
        loadpathError(
          "CheckFailed",
          `The study is not ready to run: ${errors.map((p) => p.message).join(" ")}`,
          errors.map((p) => p.fix).join(" "),
          { problems },
        ),
      )
    }
    const asset = assetFor(study)
    if (asset === undefined) {
      return Result.fail(
        loadpathError(
          "NoGeometry",
          "The study's geometry file is not loaded in this session.",
          `Re-import it: {"cmd": "geometry.import", "path": "${study.geometry.status === "none" ? "part.step" : study.geometry.source.path}"}.`,
        ),
      )
    }
    return runAnalysis({
      ready,
      stepPath: asset.stepPath,
      workDir: await jobDir(),
      onProgress,
      signal,
    })
  }

  const runCommand = (events: SessionEvent[]) =>
    exclusive("run", () =>
      cancellably("run", events, async (signal, jobDir): Promise<Outcome<ResultSummary>> => {
        const study = present()
        const outcome = await analyse(
          study,
          (stage, pct) => progress(stage, pct, events),
          signal,
          jobDir,
        )
        if (signal.aborted) return Result.fail(runCancelled("run", null))
        if (Result.isFailure(outcome)) {
          // A refused check is an answer to the request, not a failed run: no run.failed event.
          if (outcome.failure.code !== "CheckFailed") {
            lastRunNote = `Last run failed: ${outcome.failure.message}`
            emit({ type: "run.failed", error: errorReply(outcome.failure) }, events)
          }
          return Result.fail(outcome.failure)
        }
        progress("post", 100, events)
        lastRunNote = null
        results = publishResults(blobs, outcome.success, new Date().toISOString())
        changed()
        emit({ type: "run.finished", summary: outcome.success.summary }, events)
        return Result.succeed(outcome.success.summary)
      }),
    )

  const sweepCommand = (
    command: StudySweep,
    author: Author,
    events: SessionEvent[],
  ): Promise<Outcome<SweepResult>> => {
    if (command.values.length > sweepLimit) {
      return Promise.resolve(
        Result.fail(
          loadpathError(
            "SweepTooLarge",
            `This sweep has ${command.values.length} runs; the limit is ${sweepLimit}.`,
            `Send at most ${sweepLimit} values per sweep (split it up), or ask the user to raise the limit (server option --sweep-limit).`,
            { limit: sweepLimit, requested: command.values.length },
          ),
        ),
      )
    }
    const parameter = command.parameter
    if (!("item" in parameter)) {
      return Promise.resolve(
        Result.fail(
          loadpathError(
            "SolidCraftUnavailable",
            `Cannot vary the SolidCraft parameter "${parameter.solidcraft}": this session is not linked to SolidCraft.`,
            'Sweep a study item field instead, e.g. {"parameter": {"item": "load-1", "field": "value"}}.',
          ),
        ),
      )
    }
    return exclusive("sweep", () =>
      cancellably("sweep", events, async (signal, jobDir): Promise<Outcome<SweepResult>> => {
        const base = present()
        const rows: SweepRow[] = []
        const n = command.values.length
        for (const [i, value] of command.values.entries()) {
          const update = decodeCommand({
            cmd: "item.update",
            id: parameter.item,
            patch: { [parameter.field]: value },
          })
          const variant = Result.flatMap(update, (cmd) =>
            cmd.cmd === "item.update"
              ? Result.map(applyCommand(base, cmd, author), (a) => a.study)
              : Result.fail(
                  loadpathError("InvalidCommand", "Unexpected command.", "Report this bug."),
                ),
          )
          if (Result.isFailure(variant)) {
            rows.push({ value, ok: false, error: errorReply(variant.failure) })
            continue
          }
          const outcome = await analyse(
            variant.success,
            (stage, pct) => progress(stage, ((i + pct / 100) / n) * 100, events),
            signal,
            jobDir,
          )
          if (signal.aborted) return Result.fail(runCancelled("sweep", null))
          if (Result.isFailure(outcome)) {
            rows.push({ value, ok: false, error: errorReply(outcome.failure) })
            continue
          }
          const s = outcome.success.summary
          rows.push({
            value,
            ok: true,
            status: s.status,
            badge: s.quality.badge,
            pass: s.verdict.pass,
            minSafetyFactor: s.peaks.safetyFactor.min,
            peakVonMises: s.peaks.vonMises.value,
            maxDisplacement: s.peaks.displacement.value,
            singularities: s.singularities.length,
            headline: s.verdict.headline,
          })
        }
        return Result.succeed({ parameter, rows, limit: sweepLimit })
      }),
    )
  }

  // -------------------------------------------------------------------------------------------
  // Files

  /** The study with its geometry path written relative to the file it is saved in. */
  const forFile = (study: Study, file: string): Study => {
    if (study.geometry.status === "none") return study
    const asset = assetFor(study)
    const absolute = asset?.stepPath ?? resolvePath(study.geometry.source.path)
    const path = relative(dirname(file), absolute) || absolute
    return { ...study, geometry: { ...study.geometry, source: { ...study.geometry.source, path } } }
  }

  const saveCommand = async (command: StudySave): Promise<Outcome<Saved>> => {
    const target = command.path === undefined ? studyFile : resolvePath(command.path)
    if (target === null) {
      return Result.fail(
        loadpathError(
          "NoStudyPath",
          "This study has not been saved yet, so there is no file to save over.",
          'Give a path: {"cmd": "study.save", "path": "bracket.loadpath.json"}.',
        ),
      )
    }
    const text = serializeStudy(forFile(present(), target))
    try {
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, text)
    } catch (error) {
      return Result.fail(
        loadpathError(
          "WriteFailed",
          `Could not write ${target}: ${error instanceof Error ? error.message : String(error)}.`,
          "Choose a folder you can write to.",
        ),
      )
    }
    studyFile = target
    changed()
    return Result.succeed({ path: target, bytes: Buffer.byteLength(text) })
  }

  const openCommand = (command: StudyOpen, events: SessionEvent[]) =>
    exclusive("open", async (): Promise<Outcome<Opened>> => {
      const file = resolvePath(command.path)
      let text: string
      try {
        text = await readFile(file, "utf8")
      } catch {
        return Result.fail(
          loadpathError(
            "FileNotFound",
            `There is no study file at ${file}.`,
            "Check the path; relative paths are resolved against the study folder.",
          ),
        )
      }
      const parsed = parseStudy(text, file)
      if (Result.isFailure(parsed)) return Result.fail(parsed.failure)
      let study = parsed.success
      let rematch = null
      let geometryNote: string | null = null
      if (study.geometry.status === "detached") {
        const stepPath = resolve(dirname(file), study.geometry.source.path)
        const imported = await importStep(stepPath, await scratch("import"))
        if (Result.isSuccess(imported)) {
          const { index, tessellation } = imported.success
          storeGeometry(index.source.sha256, stepPath, tessellation)
          const attached = attachGeometry(study, index)
          study = attached.study
          rematch = attached.report
        } else {
          geometryNote = `${imported.failure.message} The study is open without geometry; ${imported.failure.fix}`
        }
      }
      timeline = startTimeline(study)
      studyFile = file
      results = null
      lastRunNote = null
      blobs.clear("results")
      changed()
      emit({ type: "study.changed", reason: "open" }, events)
      if (study.geometry.status === "loaded") emit({ type: "geometry.changed" }, events)
      if (rematch !== null) emit({ type: "selection.rematched", report: rematch }, events)
      return Result.succeed({
        path: file,
        geometry: study.geometry.status,
        rematch,
        ...(geometryNote === null ? {} : { note: geometryNote }),
        problems: checkStudy(study),
      })
    })

  const historyCommand = (
    command: HistoryUndo | HistoryRedo,
    events: SessionEvent[],
  ): Outcome<HistoryMove> => {
    const direction = command.cmd === "history.undo" ? "undo" : "redo"
    const before = present()
    const moved =
      direction === "undo"
        ? undoMove(timeline, moveOf(command))
        : redoMove(timeline, moveOf(command))
    return Result.map(moved, ({ timeline: next, entries }) => {
      timeline = next
      changed()
      // One event however many changes moved: clients re-read the snapshot once.
      emit({ type: "study.changed", reason: direction }, events)
      if (before.geometry !== next.present.geometry) emit({ type: "geometry.changed" }, events)
      const last = entries.at(-1)
      return {
        entries: entries.map(historySnapshot),
        entry: last === undefined ? null : historySnapshot(last),
        sentence: last === undefined ? null : describeEntry(last),
        canUndo: next.past.length > 0,
        canRedo: next.future.length > 0,
      }
    })
  }

  // -------------------------------------------------------------------------------------------
  // Agents

  const connectedAgents = (): readonly ConnectedAgent[] => {
    const first = new Map<string, Seen>()
    for (const agents of clients.values()) {
      for (const [name, seen] of agents) {
        const known = first.get(name)
        if (known === undefined || seen.order < known.order) first.set(name, seen)
      }
    }
    return [...first]
      .toSorted(([, a], [, b]) => a.order - b.order)
      .map(([name, seen]) => ({ name, since: seen.at }))
  }

  const agentsState = (): AgentsState => ({ paused, connected: connectedAgents() })

  /** Run `update` on the connection table; announce the connected list if it changed. */
  const updateClients = (update: () => void) => {
    const before = JSON.stringify(connectedAgents())
    update()
    const after = connectedAgents()
    if (JSON.stringify(after) === before) return
    changed()
    emit({ type: "agents.connected", connected: after })
  }

  const pauseCommand = (
    next: boolean,
    author: Author,
    events: SessionEvent[],
  ): Outcome<AgentsState> => {
    if (author.kind === "agent") return Result.fail(notForAgents())
    if (paused !== next) {
      paused = next
      changed()
      emit({ type: "agents.paused", paused, by: author }, events)
    }
    return Result.succeed(agentsState())
  }

  /** Someone only looked: say who and where, without rebuilding the snapshot. */
  const looked = <A>(
    cmd: LookCommandName,
    author: Author,
    events: SessionEvent[],
    outcome: Outcome<A>,
    where: (value: A) => { readonly faces: readonly FaceId[]; readonly at?: Vec3 },
  ): Outcome<A> => {
    if (Result.isSuccess(outcome)) {
      const { faces, at } = where(outcome.success)
      emit(
        {
          type: "command.read",
          cmd,
          author,
          faces: [...new Set(faces)],
          ...(at === undefined ? {} : { at }),
        },
        events,
      )
    }
    return outcome
  }

  // -------------------------------------------------------------------------------------------
  // Read commands

  const freshResults = (): Result.Result<RunResults, LoadpathError> =>
    results === null
      ? Result.fail(
          loadpathError(
            "NoResults",
            "The study has not been run yet.",
            'Run it first: {"cmd": "study.run"}.',
          ),
        )
      : results.study !== present()
        ? Result.fail(staleError())
        : Result.succeed(results)

  const renderCommand = (command: ResultsRender): Outcome<CommandValue<"results.render">> => {
    const study = present()
    const input = renderInput(command, study, assetFor(study)?.tessellation ?? null, results)
    return Result.map(
      Result.flatMap(input, (renderOptions) => render(renderOptions, command.field)),
      renderAnswer,
    )
  }

  const reportCommand = async (command: ReportExport): Promise<Outcome<ReportResult>> => {
    if ((command.format ?? "html") !== "html") {
      return Result.fail(
        loadpathError(
          "UnsupportedFormat",
          `Reports in ${command.format} format are not available yet.`,
          'Use "format": "html" (open it in a browser and print to PDF if needed).',
        ),
      )
    }
    const fresh = freshResults()
    if (Result.isFailure(fresh)) return Result.fail(fresh.failure)
    const study = present()
    const images: Record<string, Uint8Array> = {}
    for (const field of ["setup", "vonMises", "displacement", "safetyFactor"] as const) {
      const view: ResultsRender = {
        cmd: "results.render",
        field,
        view: "iso",
        width: 800,
        height: 600,
      }
      const input = renderInput(view, study, assetFor(study)?.tessellation ?? null, fresh.success)
      // A field that does not apply (no yield strength, refused run) has no picture; the
      // summary in the report says why.
      if (Result.isFailure(input)) continue
      const image = render(input.success, field)
      if (Result.isFailure(image)) return Result.fail(image.failure)
      images[field] = image.success.png
    }
    const target = resolvePath(command.path)
    let html: string
    try {
      html = buildReport(
        reportInput({
          analysis: fresh.success.analysis,
          studyFile: serializeStudy(forFile(fresh.success.study, target)),
          images,
          generatedAt: new Date().toISOString(),
        }),
      )
    } catch (error) {
      return Result.fail(
        loadpathError(
          "ReportFailed",
          `The report could not be built: ${error instanceof Error ? error.message : String(error)}.`,
          "This is a bug in Loadpath; results.summary still has the verdict and numbers.",
        ),
      )
    }
    try {
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, html)
    } catch (error) {
      return Result.fail(
        loadpathError(
          "WriteFailed",
          `Could not write ${target}: ${error instanceof Error ? error.message : String(error)}.`,
          "Choose a folder you can write to.",
        ),
      )
    }
    return Result.succeed({
      path: target,
      bytes: Buffer.byteLength(html),
      images: Object.keys(images),
    })
  }

  // -------------------------------------------------------------------------------------------

  const dispatch = async (
    command: Command,
    author: Author,
    events: SessionEvent[],
  ): Promise<Outcome> => {
    if (job !== null && !READS_DURING_JOB.has(command.cmd)) return Result.fail(busyError(job))
    if (isMutating(command)) {
      return command.cmd === "geometry.import"
        ? answer(command.cmd, importCommand(command, author, events))
        : answer(command.cmd, mutate(command, author, events))
    }
    switch (command.cmd) {
      case "geometry.query": {
        const study = present()
        if (study.geometry.status !== "loaded") {
          return Result.fail(
            loadpathError(
              "NoGeometry",
              "There is no geometry to query.",
              'Import a part first: {"cmd": "geometry.import", "path": "part.step"}.',
            ),
          )
        }
        const result = queryGeometry(command.target, {
          geometry: study.geometry.geometry,
          selections: study.selections,
        })
        return answer(
          command.cmd,
          looked(command.cmd, author, events, result, (r) =>
            queryFaces(r, command.target !== undefined),
          ),
        )
      }
      case "study.check":
        return answer(
          command.cmd,
          looked(command.cmd, author, events, Result.succeed(checkStudy(present())), problemFaces),
        )
      case "study.run":
        return answer(command.cmd, runCommand(events))
      case "results.summary":
        // A run in progress is about to replace the results: answer with its outcome.
        if (job?.kind === "run") await jobDone
        return answer(
          command.cmd,
          looked(
            command.cmd,
            author,
            events,
            Result.map(freshResults(), (r) => r.analysis.summary),
            nowhere,
          ),
        )
      case "results.probe":
        return answer(
          command.cmd,
          looked(
            command.cmd,
            author,
            events,
            Result.flatMap(freshResults(), (r) => probe(r, command)),
            probeWhere,
          ),
        )
      case "results.render":
        return answer(
          command.cmd,
          looked(command.cmd, author, events, renderCommand(command), nowhere),
        )
      case "study.sweep":
        return answer(command.cmd, sweepCommand(command, author, events))
      case "report.export":
        return answer(command.cmd, reportCommand(command))
      case "study.save":
        return answer(command.cmd, saveCommand(command))
      case "study.open":
        return answer(command.cmd, openCommand(command, events))
      case "history.undo":
        return answer(command.cmd, historyCommand(command, events))
      case "history.redo":
        return answer(command.cmd, historyCommand(command, events))
      case "agents.pause":
        return answer(command.cmd, pauseCommand(command.paused, author, events))
      case "study.cancel":
        return answer(command.cmd, cancelCommand(author))
    }
  }

  const execute = async (
    input: unknown,
    authorInput: unknown,
    client?: number,
  ): Promise<CommandResult> => {
    const author = decodeOrError(AuthorSchema, authorInput, {
      what: "author",
      code: "InvalidAuthor",
      example: { kind: "human", name: "Maya" },
    })
    if (Result.isFailure(author)) return refused(author.failure)
    const agent = author.success.kind === "agent" ? author.success.name : null
    if (client !== undefined && agent !== null) {
      updateClients(() => {
        const agents = clients.get(client)
        if (agents !== undefined && !agents.has(agent)) {
          seenCounter += 1
          agents.set(agent, { at: new Date().toISOString(), order: seenCounter })
        }
      })
    }
    if (paused && agent !== null) return refused(agentsPaused())
    const command = decodeCommand(input)
    if (Result.isFailure(command)) return refused(command.failure)
    const events: SessionEvent[] = []
    const outcome = await dispatch(command.success, author.success, events)
    return Result.isSuccess(outcome)
      ? { ok: true, value: outcome.success, events }
      : refused(outcome.failure)
  }

  /** The kept results, stale (with the reason) when they may not describe `study`. */
  const resultsSnapshot = (kept: RunResults, study: Study): ResultsSnapshot => {
    const reason =
      lastRunNote ?? (kept.study === study ? null : "The study changed after this run.")
    return { ...kept.snapshot, stale: reason !== null, staleReason: reason }
  }

  const snapshot = (): StudySnapshot => {
    if (cached !== null) return cached
    const study = present()
    cached = buildSnapshot({
      version,
      study,
      file: studyFile,
      tessellation: assetFor(study)?.ref ?? null,
      canUndo: timeline.past.length > 0,
      canRedo: timeline.future.length > 0,
      run: job ?? { state: "idle" },
      results: results === null ? null : resultsSnapshot(results, study),
      lastGlobalSize: results?.analysis.summary.mesh.size ?? null,
      sweepLimit,
      agents: agentsState(),
    })
    return cached
  }

  return {
    execute: (command, author) => execute(command, author),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    snapshot,
    blob: (id) => blobs.get(id),
    connect: () => {
      clientCounter += 1
      const id = clientCounter
      clients.set(id, new Map())
      return {
        execute: (command, author) => execute(command, author, id),
        close: () => updateClients(() => clients.delete(id)),
      }
    },
  }
}
