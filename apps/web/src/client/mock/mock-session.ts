import {
  type Author,
  AuthorSchema,
  type Command,
  type CommandJson,
  type CommandResult,
  type FaceId,
  type GeometryImport,
  type GeometryIndex,
  type LoadpathError,
  RUN_STAGES,
  type SessionEvent,
  decodeCommand,
  decodeOrError,
  errorReply,
  isMutating,
  loadpathError,
} from "@loadpath/contracts"
import {
  type Study,
  type Timeline,
  applyCommand,
  checkStudy,
  commit,
  emptyStudy,
  hasErrors,
  importGeometry,
  queryGeometry,
  describeEntry,
  redoMove,
  startTimeline,
  undoMove,
} from "@loadpath/study"
import { Result } from "effect"
import {
  blobOf,
  decodeBlob,
  type BlobArray,
  type BlobDType,
  type BlobMeta,
} from "../../protocol/blobs"
import type { ExecResult } from "../../protocol/rpc"
import type { ResultsSnapshot, RunSnapshot, TessellationRef } from "../../protocol/snapshot"
import { abortError } from "../blob-cache"
import type { ConnectionStatus, SessionClient, SnapshotResult } from "../session-client"
import { type BracketModel, type BracketParams, DEFAULT_BRACKET, buildBracket } from "./bracket"
import { buildMockSnapshot, historySnapshot } from "./snapshot"
import { faceTag, solveMock } from "./solve"

/**
 * In-browser stand-in for the Loadpath core service, for `?mock=1` and the agent demo. The study
 * model is the real one (@loadpath/study: commands, selectors, checks, history, sentences), so
 * the UI sees exactly the snapshots and events the server sends. Only the geometry (a procedural
 * L-bracket) and the results (a beam model, see solve.ts) are made up.
 */

export interface MockOptions {
  /** Delay before each agent command, so the demo can be watched. */
  readonly agentLatencyMs?: number
  readonly runDurationMs?: number
  readonly reason?: "requested" | "server-unreachable"
}

const READS_DURING_JOB = new Set<Command["cmd"]>([
  "geometry.query",
  "study.check",
  "results.summary",
  "results.probe",
  "results.render",
  "study.save",
  "study.cancel",
])

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

type Busy = Extract<RunSnapshot, { state: "busy" }>

interface Stored {
  readonly meta: BlobMeta
  readonly bytes: ArrayBuffer
}

/** Whether results still describe the study, and why not, as the server reports it. */
const staleness = (kept: string | null, studyChanged: boolean) =>
  kept !== null
    ? { stale: true, staleReason: kept }
    : studyChanged
      ? { stale: true, staleReason: "The study changed after this run." }
      : { stale: false, staleReason: null }

interface MockResults {
  readonly study: Study
  /** Why a later run left these behind ("Last run was cancelled."), or null. */
  readonly kept: string | null
  readonly snapshot: Omit<ResultsSnapshot, "stale" | "staleReason">
}

/** Read "solidcraft://l-bracket?t=5&fillet=3" or a STEP path into bracket parameters. */
export function bracketParamsFor(path: string, current: BracketParams | null): BracketParams {
  if (!path.startsWith("solidcraft://")) return DEFAULT_BRACKET
  const url = new URL(path.replace("solidcraft://", "https://solidcraft.local/"))
  const base = current ?? DEFAULT_BRACKET
  const num = (k: string, d: number) => {
    const v = url.searchParams.get(k)
    return v !== null && Number.isFinite(Number(v)) ? Number(v) : d
  }
  return { ...base, t: num("t", base.t), r: num("fillet", base.r) }
}

export class MockSessionClient implements SessionClient {
  readonly kind = "mock" as const
  private timeline: Timeline = startTimeline(emptyStudy)
  private job: Busy | null = null
  private results: MockResults | null = null
  /** Who asked to cancel the running job; the run loop stops at its next step. */
  private cancelBy: Author | null = null
  private version = 0
  private runs = 0
  private publishCount = 0
  private readonly listeners = new Set<(e: SessionEvent) => void>()
  private readonly blobs = new Map<string, Stored>()
  /** Imported brackets by sha256 (the index's source hash). */
  private readonly geometries = new Map<string, { params: BracketParams; ref: TessellationRef }>()
  private readonly opts: Required<MockOptions>

  constructor(opts: MockOptions = {}) {
    this.opts = {
      agentLatencyMs: opts.agentLatencyMs ?? 260,
      runDurationMs: opts.runDurationMs ?? 3600,
      reason: opts.reason ?? "requested",
    }
  }

  // ── SessionClient ─────────────────────────────────────────────────────────

  async execute(input: CommandJson, authorInput: Author): Promise<ExecResult> {
    const author = decodeOrError(AuthorSchema, authorInput, {
      what: "author",
      code: "InvalidAuthor",
      example: { kind: "human", name: "Maya" },
    })
    if (Result.isFailure(author)) return { ok: false, error: errorReply(author.failure) }
    if (author.success.kind === "agent" && this.opts.agentLatencyMs > 0)
      await sleep(this.opts.agentLatencyMs)
    const command = decodeCommand(input)
    if (Result.isFailure(command)) return { ok: false, error: errorReply(command.failure) }
    const events: SessionEvent[] = []
    const outcome = await this.dispatch(command.success, author.success, events)
    const result: CommandResult = Result.isSuccess(outcome)
      ? { ok: true, value: outcome.success, events }
      : { ok: false, error: errorReply(outcome.failure) }
    return result
  }

  async snapshot(): Promise<SnapshotResult> {
    return { ok: true, snapshot: this.buildSnapshot() }
  }

  subscribe(listener: (event: SessionEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async fetchBlob<D extends BlobDType>(id: string, dtype: D, signal?: AbortSignal) {
    if (signal?.aborted) throw abortError()
    const b = this.blobs.get(id)
    if (!b) throw new Error(`Blob ${id} does not exist; it belongs to an older import or run.`)
    return decodeBlob(b.meta, b.bytes, dtype)
  }

  onStatus(listener: (status: ConnectionStatus) => void): () => void {
    listener({ state: "mock", reason: this.opts.reason })
    return () => undefined
  }

  reconnect() {}

  close() {
    this.listeners.clear()
  }

  // ── Commands ──────────────────────────────────────────────────────────────

  private present(): Study {
    return this.timeline.present
  }

  private async dispatch(
    command: Command,
    author: Author,
    events: SessionEvent[],
  ): Promise<Result.Result<unknown, LoadpathError>> {
    const job = this.job
    if (job !== null && !READS_DURING_JOB.has(command.cmd)) {
      return Result.fail(
        loadpathError(
          "Busy",
          `A ${job.kind} is in progress${job.stage === null ? "" : ` (${job.stage}, ${Math.round(job.pct)}%)`}, so the study cannot change now.`,
          "Wait for it to finish (run.finished or run.failed event, or poll snapshot().run), then send the command again. Read commands such as results.summary still answer.",
        ),
      )
    }
    if (isMutating(command)) {
      if (command.cmd === "geometry.import") return this.importCommand(command, author, events)
      return Result.map(
        applyCommand(this.present(), command, author),
        ({ study, entry, created }) => {
          this.timeline = commit(this.timeline, study)
          this.changed()
          this.emit({ type: "command.applied", entry }, events)
          return { entry: historySnapshot(entry), created }
        },
      )
    }
    switch (command.cmd) {
      case "geometry.query": {
        const study = this.present()
        if (study.geometry.status !== "loaded")
          return Result.fail(
            loadpathError(
              "NoGeometry",
              "There is no geometry to query.",
              'Import a part first: {"cmd": "geometry.import", "path": "part.step"}.',
            ),
          )
        return queryGeometry(command.target, {
          geometry: study.geometry.geometry,
          selections: study.selections,
        })
      }
      case "study.check":
        return Result.succeed(checkStudy(this.present()))
      case "study.run":
        return this.run(events)
      case "study.cancel":
        if (job === null)
          return Result.fail(
            loadpathError("NothingToCancel", "Nothing is running.", "Nothing to do."),
          )
        this.cancelBy = author
        return Result.succeed({ cancelled: job.kind === "sweep" ? "sweep" : "run" })
      case "results.summary":
        return Result.map(this.fresh(), (r) => r.snapshot.summary)
      case "results.probe":
      case "results.render":
      case "study.sweep":
      case "report.export":
      case "study.save":
      case "study.open":
        return Result.fail(
          loadpathError(
            "UnsupportedFormat",
            `The in-browser demo cannot run ${command.cmd}.`,
            "Start the core service with `loadpath serve` (or use the desktop app) and reload without ?mock=1.",
          ),
        )
      case "history.undo":
      case "history.redo": {
        const direction = command.cmd === "history.undo" ? "undo" : "redo"
        const move = command.to === undefined ? { steps: command.steps ?? 1 } : { to: command.to }
        const before = this.present()
        return Result.map(
          direction === "undo" ? undoMove(this.timeline, move) : redoMove(this.timeline, move),
          ({ timeline: next, entries }) => {
            this.timeline = next
            this.changed()
            this.emit({ type: "study.changed", reason: direction }, events)
            if (before.geometry !== next.present.geometry)
              this.emit({ type: "geometry.changed" }, events)
            const last = entries.at(-1)
            return {
              entries: entries.map(historySnapshot),
              entry: last === undefined ? null : historySnapshot(last),
              sentence: last === undefined ? null : describeEntry(last),
              canUndo: next.past.length > 0,
              canRedo: next.future.length > 0,
            }
          },
        )
      }
      case "agents.pause":
        // The sample session has no external agents; pausing is a no-op that still answers.
        return Result.succeed({ paused: command.paused, connected: [] })
    }
  }

  private importCommand(command: GeometryImport, author: Author, events: SessionEvent[]) {
    const current = this.present().geometry
    const params = bracketParamsFor(
      command.path,
      current.status === "loaded"
        ? (this.geometries.get(current.source.sha256)?.params ?? null)
        : null,
    )
    const model = buildBracket(params, 2)
    const index: GeometryIndex = {
      ...model.index,
      source: {
        kind: command.path.startsWith("solidcraft://") ? "solidcraft" : "step",
        path: command.path,
        sha256: model.index.source.sha256,
        units: "mm",
      },
    }
    this.storeGeometry(index.source.sha256, params, model)
    const next = importGeometry(this.present(), command, index, author)
    this.timeline = commit(this.timeline, next.study)
    this.changed()
    this.emit({ type: "command.applied", entry: next.entry }, events)
    this.emit({ type: "geometry.changed" }, events)
    const r = next.report
    if (r.matched.length + r.ambiguous.length + r.lost.length > 0)
      this.emit({ type: "selection.rematched", report: r }, events)
    return Promise.resolve(
      Result.succeed({ entry: historySnapshot(next.entry), faces: index.faces.length, rematch: r }),
    )
  }

  private storeGeometry(sha: string, params: BracketParams, model: BracketModel) {
    if (this.geometries.has(sha)) return
    const t = model.tessellation
    const faceTags = new Uint32Array(t.triangleFace.length)
    t.triangleFace.forEach((fi, k) => {
      faceTags[k] = faceTag(t.faceIds[fi] ?? ("f0" as FaceId))
    })
    const ids = this.publish(`geometry-${sha}`, {
      positions: [t.positions, 3],
      normals: [t.normals, 3],
      indices: [t.indices, 3],
      faceIds: [faceTags, 1],
    })
    this.geometries.set(sha, {
      params,
      ref: {
        positions: ids["positions"] ?? "",
        normals: ids["normals"] ?? "",
        indices: ids["indices"] ?? "",
        faceIds: ids["faceIds"] ?? "",
        vertices: t.positions.length / 3,
        triangles: t.indices.length / 3,
      },
    })
  }

  private publish(group: string, arrays: Record<string, readonly [BlobArray, number]>) {
    this.publishCount += 1
    const ids: Record<string, string> = {}
    for (const [key, [array, itemSize]] of Object.entries(arrays)) {
      const id = `${group}-${this.publishCount}-${key}`
      this.blobs.set(id, blobOf(id, array, itemSize))
      ids[key] = id
    }
    return ids
  }

  private fresh(): Result.Result<MockResults, LoadpathError> {
    if (this.results === null)
      return Result.fail(
        loadpathError(
          "NoResults",
          "The study has not been run yet.",
          'Run it first: {"cmd": "study.run"}.',
        ),
      )
    if (this.results.study !== this.present())
      return Result.fail(
        loadpathError(
          "ResultsStale",
          "The study changed after the last run, so its results no longer describe it.",
          'Run it again: {"cmd": "study.run"}.',
        ),
      )
    return Result.succeed(this.results)
  }

  private async run(events: SessionEvent[]): Promise<Result.Result<unknown, LoadpathError>> {
    const study = this.present()
    const problems = checkStudy(study)
    const geometry = study.geometry
    const params =
      geometry.status === "loaded" ? this.geometries.get(geometry.source.sha256)?.params : undefined
    if (hasErrors(problems) || params === undefined) {
      const errors = problems.filter((p) => p.severity === "error")
      return Result.fail(
        loadpathError(
          "CheckFailed",
          `The study is not ready to run: ${errors.map((p) => p.message).join(" ")}`,
          errors.map((p) => p.fix).join(" ") || "Import the part again.",
          { problems },
        ),
      )
    }
    this.job = {
      state: "busy",
      kind: "run",
      stage: null,
      pct: 0,
      startedAt: new Date().toISOString(),
    }
    this.changed()
    try {
      const shares = [0.3, 0.38, 0.24, 0.08]
      const total = this.opts.runDurationMs
      for (const [i, stage] of RUN_STAGES.entries()) {
        const share = shares[i] ?? 0.25
        const steps = Math.max(1, Math.round((total * share) / 90))
        for (let k = 0; k <= steps; k++) {
          const pct = Math.round((k / steps) * 100)
          this.job = { ...this.job, stage, pct }
          this.changed()
          this.emit({ type: "run.progress", stage, pct }, events)
          if (total > 0) await sleep((total * share) / steps)
          const by = this.cancelBy
          if (by !== null) {
            this.cancelBy = null
            if (this.results !== null)
              this.results = { ...this.results, kept: "Last run was cancelled." }
            this.job = null
            this.emit({ type: "run.cancelled", kind: "run", by }, events)
            return Result.fail(
              loadpathError(
                "RunCancelled",
                "The run was cancelled; the study and the last results are as they were.",
                "Run the study again when ready.",
              ),
            )
          }
        }
      }
      this.runs += 1
      const solution = solveMock(study, params, this.runs)
      if (solution === null)
        return Result.fail(
          loadpathError(
            "CheckFailed",
            "The part has no material.",
            "Assign a material, then run again.",
          ),
        )
      const s = solution.skin
      const ids = this.publish("results", {
        positions: [s.positions, 3],
        indices: [s.indices, 3],
        faceIds: [s.faceTags, 1],
        vonMises: [s.vonMises, 1],
        displacement: [s.displacement, 3],
        displacementMagnitude: [s.displacementMagnitude, 1],
        principal: [s.principal, 3],
        ...(s.safetyFactor === null ? {} : { safetyFactor: [s.safetyFactor, 1] as const }),
        trusted: [s.trusted, 1],
      })
      for (const id of this.blobs.keys())
        if (id.startsWith("results-") && !Object.values(ids).includes(id)) this.blobs.delete(id)
      const field = (
        key: string,
        array: Float32Array | Uint8Array,
        itemSize: number,
        unit: string,
      ) => {
        let lo = Infinity
        let hi = -Infinity
        for (let i = 0; i < array.length / itemSize; i++) {
          let v = array[i * itemSize] ?? 0
          if (itemSize === 3) v = Math.hypot(v, array[i * 3 + 1] ?? 0, array[i * 3 + 2] ?? 0)
          if (v < lo) lo = v
          if (v > hi) hi = v
        }
        return { blob: ids[key] ?? "", itemSize, range: [lo, hi] as const, unit }
      }
      this.results = {
        study,
        kept: null,
        snapshot: {
          finishedAt: new Date().toISOString(),
          summary: solution.summary,
          skin: {
            positions: ids["positions"] ?? "",
            indices: ids["indices"] ?? "",
            faceIds: ids["faceIds"] ?? "",
            vertices: s.positions.length / 3,
            triangles: s.indices.length / 3,
          },
          fields: {
            vonMises: field("vonMises", s.vonMises, 1, "MPa"),
            displacement: field("displacement", s.displacement, 3, "mm"),
            displacementMagnitude: field("displacementMagnitude", s.displacementMagnitude, 1, "mm"),
            principal: field("principal", s.principal, 3, "MPa"),
            safetyFactor:
              s.safetyFactor === null ? null : field("safetyFactor", s.safetyFactor, 1, ""),
            trusted: field("trusted", s.trusted, 1, ""),
          },
        },
      }
      this.lastGlobalSize = solution.meshSize
      this.job = null
      this.changed()
      this.emit({ type: "run.finished", summary: solution.summary }, events)
      return Result.succeed(solution.summary)
    } finally {
      this.job = null
      this.changed()
    }
  }

  private lastGlobalSize: number | null = null

  // ── Snapshot ──────────────────────────────────────────────────────────────

  private changed() {
    this.version += 1
  }

  private buildSnapshot() {
    const study = this.present()
    const g = study.geometry
    return buildMockSnapshot({
      version: this.version,
      study,
      tessellation:
        g.status === "loaded" ? (this.geometries.get(g.source.sha256)?.ref ?? null) : null,
      canUndo: this.timeline.past.length > 0,
      canRedo: this.timeline.future.length > 0,
      run: this.job ?? { state: "idle" },
      results:
        this.results === null
          ? null
          : {
              ...this.results.snapshot,
              ...staleness(this.results.kept, this.results.study !== study),
            },
      lastGlobalSize: this.lastGlobalSize,
      sweepLimit: 25,
    })
  }

  private emit(e: SessionEvent, into: SessionEvent[]) {
    into.push(e)
    for (const l of this.listeners) l(e)
  }
}
