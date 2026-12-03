import { runCancelledToast, runFinishedToast } from "../lib/run-toast"
import type { Author, CommandJson, CommandName, FaceId, ResultSummary } from "@loadpath/contracts"
import { toast } from "sonner"
import { create } from "zustand"
import { isAbort } from "../client/blob-cache"
import type { ConnectionStatus, SessionClient } from "../client/session-client"
import { findItem } from "../lib/study-view"
import type { ExecError, ExecResult } from "../protocol/rpc"
import type { HistorySnapshot, StudySnapshot } from "../protocol/snapshot"
import {
  loadGeometryScene,
  loadResultScene,
  type GeometryScene,
  type ResultScene,
} from "./scene-loader"
import { useUi } from "./ui-store"

/** The person at this keyboard. Agents identify themselves through their MCP client name. */
export const LOCAL_AUTHOR: Author = { kind: "human", name: "You" }

/**
 * Activity rows that are not history entries (those come from the snapshot, so undo removes
 * them): run outcomes and undo/redo moves.
 */
export type ActivityEvent =
  | {
      readonly kind: "run"
      readonly id: string
      readonly at: string
      readonly summary: ResultSummary
    }
  | {
      readonly kind: "run-failed"
      readonly id: string
      readonly at: string
      readonly error: ExecError
    }
  | {
      readonly kind: "run-cancelled"
      readonly id: string
      readonly at: string
      readonly by: Author
    }
  | {
      readonly kind: "moved"
      readonly id: string
      readonly at: string
      readonly direction: "undo" | "redo" | "open"
    }

export interface AgentFocus {
  readonly author: Author
  readonly faces: readonly FaceId[]
  /** The command the agent ran or read with; the cursor says it in words (lib/agent-phrase). */
  readonly cmd: CommandName
  /** Bumps on every new focus so the cursor can ripple. */
  readonly seq: number
}

interface SessionState {
  status: ConnectionStatus
  clientKind: SessionClient["kind"] | null
  snapshot: StudySnapshot | null
  geometry: GeometryScene | null
  results: ResultScene | null
  /** Why the viewport could not load the part or the results (a blob failed to decode). */
  sceneError: string | null
  progress: { stage: string; pct: number } | null
  /** Why the last Run was refused (Busy, CheckFailed, a solver error): shown in the Run area. */
  runError: ExecError | null
  /** How the last run ended; a cancel is neither news to announce nor a failure. */
  runEnd: "finished" | "failed" | "cancelled" | null
  /** When the current run's first progress arrived (ms), for the time-left estimate. */
  runStartedAt: number | null
  /** When the latest progress event arrived (ms); the estimate is as of then, not of render. */
  progressAt: number | null
  activity: ActivityEvent[]
  agentFocus: AgentFocus | null
  lastAgentAt: number
  /** True while an agent has acted in the last few seconds. */
  agentWorking: boolean
}

let client: SessionClient | null = null
let refreshing: Promise<void> | null = null
let refreshAgain = false
let geometryLoad: { key: string; controller: AbortController } | null = null
let resultLoad: { key: string; controller: AbortController } | null = null
let focusSeq = 0
let eventSeq = 0
let workingTimer: ReturnType<typeof setTimeout> | undefined
const AGENT_IDLE_MS = 7000

export const useSession = create<SessionState>(() => ({
  status: { state: "connecting", url: "" },
  clientKind: null,
  snapshot: null,
  geometry: null,
  results: null,
  sceneError: null,
  progress: null,
  runError: null,
  runEnd: null,
  runStartedAt: null,
  progressAt: null,
  activity: [],
  agentFocus: null,
  lastAgentAt: 0,
  agentWorking: false,
}))

export const getClient = () => client

/** Errors carry the server's fix as the description (sonner). */
export function pushToast(t: { tone: "error" | "info"; message: string; fix?: string }) {
  if (t.tone === "error") toast.error(t.message, { description: t.fix, duration: 9000 })
  else toast(t.message, { description: t.fix })
}

/** Record agent activity: drives the "working" pill and the cursor fade. */
function agentActed(focus: AgentFocus) {
  clearTimeout(workingTimer)
  workingTimer = setTimeout(() => useSession.setState({ agentWorking: false }), AGENT_IDLE_MS)
  useSession.setState({ agentFocus: focus, lastAgentAt: Date.now(), agentWorking: true })
}

const pushActivity = (item: ActivityEvent) =>
  useSession.setState((s) => ({ activity: [...s.activity.slice(-400), item] }))

const nextId = (prefix: string) => `${prefix}${++eventSeq}`

/** Load the part and result blobs a snapshot names, cancelling loads for older snapshots. */
function loadScenes(c: SessionClient, snap: StudySnapshot) {
  const g = snap.geometry
  const tess = g.status === "loaded" ? g.tessellation : null
  if (tess === null) {
    geometryLoad?.controller.abort()
    geometryLoad = null
    if (useSession.getState().geometry !== null) useSession.setState({ geometry: null })
  } else if (
    geometryLoad?.key !== tess.positions &&
    useSession.getState().geometry?.key !== tess.positions
  ) {
    geometryLoad?.controller.abort()
    const load = { key: tess.positions, controller: new AbortController() }
    geometryLoad = load
    loadGeometryScene(c, tess, load.controller.signal).then(
      (scene) => {
        if (geometryLoad !== load) return
        geometryLoad = null
        useSession.setState({ geometry: scene, sceneError: null })
        useUi.getState().requestView("fit")
      },
      (e: unknown) => {
        if (geometryLoad === load) geometryLoad = null
        if (!isAbort(e))
          useSession.setState({ sceneError: e instanceof Error ? e.message : String(e) })
      },
    )
  }

  const r = snap.results
  const skin = r?.skin ?? null
  const fields = r?.fields ?? null
  if (skin === null || fields === null) {
    resultLoad?.controller.abort()
    resultLoad = null
    if (useSession.getState().results !== null) useSession.setState({ results: null })
  } else if (
    resultLoad?.key !== skin.positions &&
    useSession.getState().results?.key !== skin.positions
  ) {
    resultLoad?.controller.abort()
    const load = { key: skin.positions, controller: new AbortController() }
    resultLoad = load
    loadResultScene(c, skin, fields, load.controller.signal).then(
      (scene) => {
        if (resultLoad !== load) return
        resultLoad = null
        useSession.setState({ results: scene, sceneError: null })
      },
      (e: unknown) => {
        if (resultLoad === load) resultLoad = null
        if (!isAbort(e))
          useSession.setState({ sceneError: e instanceof Error ? e.message : String(e) })
      },
    )
  }
}

async function refreshOnce(c: SessionClient) {
  const res = await c.snapshot()
  if (client !== c) return
  if (!res.ok) {
    pushToast({ tone: "error", message: res.error.message, fix: res.error.fix })
    return
  }
  const snap = res.snapshot
  const current = useSession.getState().snapshot
  // Replies can overtake each other; never go back to an older study state.
  if (current !== null && snap.version < current.version) return
  useSession.setState({
    snapshot: snap,
    ...(snap.run.state === "idle" ? { progress: null } : {}),
  })
  loadScenes(c, snap)
}

/** Re-read the snapshot. Calls during a refresh coalesce into one more refresh after it. */
export function refresh(): Promise<void> {
  const c = client
  if (c === null) return Promise.resolve()
  if (refreshing !== null) {
    refreshAgain = true
    return refreshing
  }
  const loop = async () => {
    try {
      for (;;) {
        refreshAgain = false
        await refreshOnce(c)
        // Changes arrived during the read: read once more (only while this client is current).
        if (!refreshAgain || getClient() !== c) break
      }
    } finally {
      // Cleared in the same tick as the last check, so a later call starts a fresh read
      // instead of joining one that has already finished.
      refreshing = null
    }
  }
  refreshing = loop()
  return refreshing
}

/** The faces an applied command touched, read from the refreshed snapshot. */
function touchedFaces(
  entry: { readonly cmd: { readonly cmd: string; readonly name?: string } },
  created: readonly string[],
  snap: StudySnapshot | null,
): readonly FaceId[] {
  if (snap === null) return []
  const fromItems = created.flatMap((id) => findItem(snap, id)?.faces ?? [])
  if (fromItems.length > 0) return fromItems as FaceId[]
  if (entry.cmd.cmd === "selection.name") {
    const set = snap.selections.find((s) => s.name === entry.cmd.name)
    return (set?.members.flatMap((m) => m.faces) ?? []) as FaceId[]
  }
  return []
}

/** Items created by `author` since `before`, newest last. */
const createdSince = (
  before: StudySnapshot | null,
  after: StudySnapshot | null,
  author: Author,
) => {
  const known = new Set(before?.items.map((i) => i.id) ?? [])
  return (after?.items ?? [])
    .filter(
      (i) =>
        !known.has(i.id) && i.createdBy.kind === author.kind && i.createdBy.name === author.name,
    )
    .map((i) => i.id)
}

export function attachClient(c: SessionClient) {
  client?.close()
  client = c
  geometryLoad?.controller.abort()
  resultLoad?.controller.abort()
  geometryLoad = null
  resultLoad = null
  useSession.setState({
    clientKind: c.kind,
    activity: [],
    snapshot: null,
    geometry: null,
    results: null,
    sceneError: null,
    runError: null,
    progress: null,
  })
  c.onStatus((status) => {
    if (client !== c) return
    useSession.setState({ status })
    // A (re)connected session may have changed while we were away.
    if (status.state === "connected" || status.state === "mock") void refresh()
  })
  c.subscribe((e) => {
    if (client !== c) return
    switch (e.type) {
      case "command.applied": {
        const entry = e.entry
        const before = useSession.getState().snapshot
        void refresh().then(() => {
          if (entry.author.kind !== "agent") return
          const after = useSession.getState().snapshot
          agentActed({
            author: entry.author,
            faces: touchedFaces(entry, createdSince(before, after, entry.author), after),
            cmd: entry.cmd.cmd,
            seq: ++focusSeq,
          })
        })
        break
      }
      case "study.changed":
        pushActivity({
          kind: "moved",
          id: nextId("m"),
          at: new Date().toISOString(),
          direction: e.reason,
        })
        void refresh()
        break
      case "run.progress":
        useSession.setState((st) => ({
          progress: { stage: e.stage, pct: e.pct },
          runError: null,
          runStartedAt: st.runStartedAt ?? Date.now(),
          progressAt: Date.now(),
        }))
        break
      case "run.finished":
        pushActivity({
          kind: "run",
          id: nextId("r"),
          at: new Date().toISOString(),
          summary: e.summary,
        })
        // Long runs end in a toast that says what happened; the verdict card says the rest.
        toast(runFinishedToast(useSession.getState().runStartedAt, Date.now()))
        useSession.setState({
          progress: null,
          runError: null,
          runStartedAt: null,
          runEnd: "finished",
        })
        // Show the new result: stress plot, old probes cleared (they belong to the previous run).
        useUi.getState().set({
          plot: useUi.getState().plot ?? "vonMises",
          probes: [],
          editor: null,
          unseenDone: ["mesh", "results"],
        })
        void refresh()
        break
      case "run.failed":
        pushActivity({
          kind: "run-failed",
          id: nextId("f"),
          at: new Date().toISOString(),
          error: e.error,
        })
        useSession.setState({
          progress: null,
          runError: e.error,
          runStartedAt: null,
          runEnd: "failed",
        })
        toast.error(`Solve failed: ${e.error.message}`, { description: e.error.fix })
        void refresh()
        break
      case "run.cancelled": {
        pushActivity({
          kind: "run-cancelled",
          id: nextId("c"),
          at: new Date().toISOString(),
          by: e.by,
        })
        const kept = useSession.getState().snapshot?.results !== null
        useSession.setState({
          progress: null,
          runError: null,
          runStartedAt: null,
          runEnd: "cancelled",
        })
        toast(runCancelledToast(e.kind, kept))
        void refresh()
        break
      }
      case "command.read":
        // An agent only looked: show where (the ghost highlight), without a history row.
        if (e.author.kind === "agent")
          agentActed({ author: e.author, faces: e.faces, cmd: e.cmd, seq: ++focusSeq })
        break
      case "geometry.changed":
      case "selection.rematched":
      case "agents.paused":
      case "agents.connected":
        void refresh()
        break
    }
  })
}

/** Commands whose failure belongs in the Run area rather than a toast. */
const RUN_AREA = new Set<string>(["study.run", "study.sweep"])

/**
 * Execute as the local user. Busy and run refusals go to the Run area; other failures surface as
 * a toast with the server's fix. Reads refresh nothing; changes arrive as events.
 */
export async function exec(
  command: CommandJson,
  opts: { quiet?: boolean } = {},
): Promise<ExecResult> {
  const c = client
  if (c === null)
    return {
      ok: false,
      error: {
        code: "Disconnected",
        retry: "safe",
        message: "Not connected to a Loadpath session yet.",
        fix: "Wait a moment for the connection, or reload the page.",
      },
    }
  if (RUN_AREA.has(command.cmd)) useSession.setState({ runError: null })
  const res = await c.execute(command, LOCAL_AUTHOR)
  // A cancelled run is not a failure: the run.cancelled event already said what happened.
  if (!res.ok && res.error.code !== "RunCancelled") {
    if (RUN_AREA.has(command.cmd) || res.error.code === "Busy")
      useSession.setState({ runError: res.error })
    else if (!opts.quiet)
      pushToast({ tone: "error", message: res.error.message, fix: res.error.fix })
  }
  return res
}

/** Undo every change after `entryId`, one history.undo at a time (the server has no "undo to"). */
export async function rollBackTo(entryId: string) {
  const history = useSession.getState().snapshot?.history ?? []
  const index = history.findIndex((h) => h.id === entryId)
  const steps = history.length - index - 1
  if (index < 0 || steps < 1) return
  // One command, one undo step on the server, however many changes it removes.
  await exec({ cmd: "history.undo", steps })
}

/** Undo `entryId` and everything after it, as one step. */
export async function undoFrom(entryId: string) {
  const entry = useSession.getState().snapshot?.history.find((h) => h.id === entryId)
  if (entry) await exec({ cmd: "history.undo", to: entry.id })
}

/** "Claude (agent): Added …" → "Added …": the activity row's author is shown separately. */
export const entryText = (h: HistorySnapshot): string => {
  const prefix = `${h.author.name} (${h.author.kind}): `
  return h.sentence.startsWith(prefix) ? h.sentence.slice(prefix.length) : h.sentence
}

export const clearRunError = () => useSession.setState({ runError: null })
export const clearAgentFocus = () => useSession.setState({ agentFocus: null })
