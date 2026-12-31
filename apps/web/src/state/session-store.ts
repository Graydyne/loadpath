import {
  RunAnsweredSchema,
  type HistoryEntry,
  type SessionId,
  type TabId,
  snapshotOrder,
  isPerson,
} from "@loadpath/contracts"
import { Option, Schema } from "effect"
import { runCancelledToast } from "../lib/run-toast"
import { PLAYBACK_STEP_MS, type PlaybackStep, planPlayback } from "../lib/agent-playback"
import type {
  Author,
  CommandJson,
  CommandName,
  FaceId,
  ResultSummary,
  Vec3,
} from "@loadpath/contracts"
import { errorForPerson, resultForPerson } from "../lib/person-error"
import { type Timers, createTimers } from "../lib/timers"
import { notify } from "../lib/toast"
import { create } from "zustand"
import { isAbort } from "../client/blob-cache"
import type { ClientCapabilities, ConnectionStatus, SessionClient } from "../client/session-client"
import { SERVER_CAPABILITIES } from "../client/ws-client"
import { findItem } from "../lib/study-view"
import { LOCAL_AUTHOR, affectedRow } from "../lib/history-step"
import type { ExecError, ExecResult } from "../protocol/rpc"
import type { StudySnapshot } from "../protocol/snapshot"
import {
  loadGeometryScene,
  loadMeshScene,
  loadResultScene,
  loadVolumeScene,
  type MeshScene,
  type VolumeScene,
  type GeometryScene,
  type ResultScene,
} from "./scene-loader"
import {
  AGENT_BUSY_MS,
  type AgentTurn,
  agentTurnAfter,
  agentWorkingNow,
  isAgentJob,
} from "../lib/agent-turn"
import {
  loadError,
  NO_LOAD,
  reduceSceneLoad,
  type SceneLoad,
  type SceneLoadEvent,
} from "./scene-load"
import { shownTab, shownTitle, useTabs } from "./tabs-store"
import { currentJob, IDLE, reduceRun, type CurrentJob, type Run, type RunEvent } from "./run"

export { LOCAL_AUTHOR }

/**
 * Activity rows that are not history entries (those come from the snapshot, so undo removes
 * them): run outcomes and undo/redo moves.
 */
export type ActivityEvent =
  | {
      readonly kind: "run"
      readonly id: string
      readonly at: string
      /** Who started the run. */
      readonly by: Author
      readonly summary: ResultSummary
    }
  | {
      readonly kind: "run-failed"
      readonly id: string
      readonly at: string
      /** Who started the run. */
      readonly by: Author
      readonly error: ExecError
    }
  | {
      readonly kind: "run-cancelled"
      readonly id: string
      readonly at: string
      readonly by: Author
    }
  | {
      /** An agent opened the report page (report.show): the page changed, and who did it. */
      readonly kind: "report-shown"
      readonly id: string
      readonly at: string
      readonly by: Author
    }
  | {
      readonly kind: "moved"
      readonly id: string
      readonly at: string
      readonly direction: "open"
    }
  | {
      /** An undo or redo: who moved it, and the changes it moved (newest first for undo). */
      readonly kind: "moved"
      readonly id: string
      readonly at: string
      readonly direction: "undo" | "redo"
      readonly by: Author
      readonly entries: readonly HistoryEntry[]
    }

export interface AgentFocus {
  readonly author: Author
  readonly faces: readonly FaceId[]
  /** The command the agent ran or read with; the cursor says it in words (lib/agent-phrase). */
  readonly cmd: CommandName
  /** The point it looked at, when it looked at one: the cursor goes there, not to the faces. */
  readonly at?: Vec3
  /** Where that is, in the session's words ("the weakest spot, the underside of the base"). */
  readonly place?: string
  /** Bumps on every new focus so the cursor can ripple. */
  readonly seq: number
}

/** An agent's commands that arrive together, until they are played back as one batch. */
interface AgentBatch {
  /** The study before the first of them. */
  readonly before: StudySnapshot | null
  readonly entries: readonly HistoryEntry[]
}

/**
 * What this client follows as it happens in the shown study, apart from the study itself (the
 * snapshot). It ends when the study is left (another tab, session or client): `freshFollowing`
 * names every field, so none carries over.
 */
interface Following {
  /** The session all of this is about; null until its first snapshot arrives. */
  session: SessionId | null
  /** The Run area's run: going, or how the last one ended (state/run.ts). */
  run: Run
  activity: ActivityEvent[]
  /** The tree row an undo or redo changed, for the tree to select (a new `seq` each time). */
  revealed: { readonly row: string; readonly seq: number } | null
  agentFocus: AgentFocus | null
  lastAgentAt: number
  /** True while an agent has acted in the last few seconds. */
  agentWorking: boolean
  /** An agent's batch still being gathered; null when none is. */
  batch: AgentBatch | null
  /** Rows of an agent's batch not yet played back (lib/agent-playback): the tree hides them. */
  hiddenRows: ReadonlySet<string>
  /** Whether an agent batch is playing back now, step by step. */
  playing: boolean
  /** Tree rows the agent changed in its current turn: the only rows with the agent marker. */
  agentTurn: AgentTurn
  /** The agent's timers: looking again whether it works, gathering a batch, the next step. */
  timers: Timers<"working" | "batch" | "step">
}

const freshFollowing = (): Following => ({
  session: null,
  run: IDLE,
  activity: [],
  revealed: null,
  agentFocus: null,
  lastAgentAt: 0,
  agentWorking: false,
  batch: null,
  hiddenRows: new Set(),
  playing: false,
  agentTurn: new Set(),
  timers: createTimers(),
})

/** A part import this client asked for that is on its way, and the tab it opens in. */
interface PartImport {
  /** Null in a session without tabs. */
  readonly tab: TabId | null
}

interface SessionState extends Following {
  status: ConnectionStatus
  /** What the attached client can do; the server's until one attaches (the default target). */
  capabilities: ClientCapabilities
  snapshot: StudySnapshot | null
  geometry: GeometryScene | null
  results: ResultScene | null
  /** The run before the last one, loaded only while the compare view shows it (wantPrevious). */
  previous: ResultScene | null
  /** Whether a compare view is showing the previous run, so its fields are worth loading. */
  previousWanted: boolean
  /** The mesh mesh.generate made, drawn before any results. */
  mesh: MeshScene | null
  /** The part's scene load: on its way, or why it failed (state/scene-load.ts). */
  geometryLoad: SceneLoad
  /** The result contour's scene load, apart from the part's: one failing never hides the other. */
  resultLoad: SceneLoad
  /** The generated mesh's scene load. */
  meshLoad: SceneLoad
  /** The previous run's scene load. */
  previousLoad: SceneLoad
  /** The solved volume a drawn section's cut face is filled from (wantVolume). */
  volume: VolumeScene | null
  /** Whether a section is drawn, so the volume is worth loading. */
  volumeWanted: boolean
  /** The volume's scene load. */
  volumeLoad: SceneLoad
  /** Read with `importingIn`: each import shows only in the tab it opens in. */
  imports: readonly PartImport[]
}

let client: SessionClient | null = null
let refreshing: Promise<void> | null = null
let refreshAgain = false
let focusSeq = 0
let eventSeq = 0

/** Re-read whether the agent is working now (lib/agent-turn): after a beat, or when a job ends. */
function settleWorking() {
  const s = useSession.getState()
  const agentWorking = agentWorkingNow({
    sinceLastMs: Date.now() - s.lastAgentAt,
    playing: s.playing,
    agentJob: isAgentJob(s.run),
  })
  if (agentWorking !== s.agentWorking) useSession.setState({ agentWorking })
  // Still working: look again after the next beat.
  if (agentWorking) s.timers.set("working", AGENT_BUSY_MS, settleWorking)
}

export const useSession = create<SessionState>(() => ({
  status: { state: "connecting", url: "" },
  capabilities: SERVER_CAPABILITIES,
  snapshot: null,
  geometry: null,
  results: null,
  previous: null,
  previousWanted: false,
  mesh: null,
  geometryLoad: NO_LOAD,
  resultLoad: NO_LOAD,
  meshLoad: NO_LOAD,
  previousLoad: NO_LOAD,
  volume: null,
  volumeWanted: false,
  volumeLoad: NO_LOAD,
  imports: [],
  ...freshFollowing(),
}))

export const getClient = () => client

/** Leave the shown study: what was followed in it ends, its timers with it. */
export function leaveStudy() {
  useSession.getState().timers.end()
  useSession.setState(freshFollowing())
}

/** A check to make after waiting: whether the study shown now is still the one shown then. */
export function stillShown(): () => boolean {
  const { timers } = useSession.getState()
  return () => !timers.ended()
}

/** Whether a part this client asked for is on its way in `tab`. */
export const importingIn = (s: Pick<SessionState, "imports">, tab: TabId | null): boolean =>
  s.imports.some((i) => i.tab === tab)

/** Whether a part this client asked for is on its way in the shown tab. */
export const useImporting = (): boolean => {
  const tab = useTabs((t) => t.view?.shown.id ?? null)
  return useSession((s) => importingIn(s, tab))
}

/** What is running now: the one reading of the run for every surface (`currentJob`). */
export const jobOf = (s: Pick<SessionState, "snapshot" | "run">): CurrentJob | null =>
  s.snapshot === null ? null : currentJob(s.snapshot.run, s.run)

/**
 * Whether the result scene this snapshot names is loaded, so the verdict and its contour appear
 * together. True when there is nothing to load, or the load failed (the card then says so).
 */
export const resultsDrawable = (
  s: Pick<SessionState, "snapshot" | "results"> & { readonly resultLoad?: SceneLoad },
): boolean => {
  const skin = s.snapshot?.results?.skin ?? null
  if (skin === null || loadError(s.resultLoad ?? NO_LOAD, skin.positions) !== null) return true
  return s.results?.key === skin.positions
}

/** Errors carry the server's fix as the description (sonner). */
export function pushToast(t: { tone: "error" | "info"; message: string; fix?: string }) {
  notify({
    tone: t.tone,
    message: t.message,
    ...(t.fix === undefined ? {} : { description: t.fix }),
    ...(t.tone === "error" ? { duration: 9000 } : {}),
  })
}

/** Record agent activity: drives the "working" pill and the cursor fade. */
function agentActed(focus: AgentFocus) {
  useSession.setState({ agentFocus: focus, lastAgentAt: Date.now(), agentWorking: true })
  useSession.getState().timers.set("working", AGENT_BUSY_MS, settleWorking)
}

const pushActivity = (item: ActivityEvent) =>
  useSession.setState((s) => ({ activity: [...s.activity.slice(-400), item] }))

const nextId = (prefix: string) => `${prefix}${++eventSeq}`

const runEvent = (e: RunEvent) => useSession.setState((s) => ({ run: reduceRun(s.run, e) }))

type LoadSlot = "geometryLoad" | "resultLoad" | "meshLoad" | "previousLoad" | "volumeLoad"

/** Step one scene load; returns the load before and after, so the caller can start or abort. */
function stepLoad(slot: LoadSlot, e: SceneLoadEvent): { before: SceneLoad; after: SceneLoad } {
  const before = useSession.getState()[slot]
  const after = reduceSceneLoad(before, e)
  if (after !== before) useSession.setState({ [slot]: after })
  return { before, after }
}

/** A scene a snapshot names: its key (the positions blob) and how to load it. */
interface Wanted<S> {
  readonly key: string
  readonly fetch: (signal: AbortSignal) => Promise<S>
}

/**
 * Want a scene (or none) in one slot: abort a load the snapshot no longer names, start the new one,
 * and keep its scene only if the slot still wants it when it arrives.
 */
function wantScene<S extends { readonly key: string }>(
  slot: LoadSlot,
  wanted: Wanted<S> | null,
  loaded: S | null,
  keep: (scene: S | null) => void,
) {
  const key = wanted?.key ?? null
  const { before, after } = stepLoad(slot, { type: "want", key, loaded: loaded?.key ?? null })
  if (before.state === "loading" && after !== before) before.abort.abort()
  if (wanted === null) {
    if (loaded !== null) keep(null)
    return
  }
  if (after.state !== "loading" || after === before) return
  wanted.fetch(after.abort.signal).then(
    (scene) => {
      const step = stepLoad(slot, { type: "loaded", key: wanted.key })
      if (step.after !== step.before) keep(scene)
    },
    (e: unknown) => {
      if (isAbort(e)) return
      const error = e instanceof Error ? e.message : String(e)
      stepLoad(slot, { type: "failed", key: wanted.key, error })
    },
  )
}

/** Load the part and result blobs a snapshot names, cancelling loads for older snapshots. */
function loadScenes(c: SessionClient, snap: StudySnapshot) {
  const g = snap.geometry
  const tess = g.status === "loaded" ? g.tessellation : null
  wantScene(
    "geometryLoad",
    tess === null ? null : { key: tess.positions, fetch: (s) => loadGeometryScene(c, tess, s) },
    useSession.getState().geometry,
    (geometry) => useSession.setState({ geometry }),
  )
  const skin = snap.results?.skin ?? null
  const fields = snap.results?.fields ?? null
  const heat = snap.results?.heat ?? null
  wantScene(
    "resultLoad",
    skin === null || (fields === null && heat === null)
      ? null
      : { key: skin.positions, fetch: (s) => loadResultScene(c, skin, fields, heat, s) },
    useSession.getState().results,
    (results) => useSession.setState({ results }),
  )
  const generated = snap.mesh.generated
  wantScene(
    "meshLoad",
    generated === null
      ? null
      : { key: generated.skin.positions, fetch: (s) => loadMeshScene(c, generated, s) },
    useSession.getState().mesh,
    (mesh) => useSession.setState({ mesh }),
  )
  const before = useSession.getState().previousWanted ? (snap.previousResults ?? null) : null
  const beforeSkin = before?.skin ?? null
  const beforeFields = before?.fields ?? null
  wantScene(
    "previousLoad",
    beforeSkin === null || beforeFields === null
      ? null
      : {
          key: beforeSkin.positions,
          // Comparing two runs compares their stress; the previous run's heat is not kept.
          fetch: (s) => loadResultScene(c, beforeSkin, beforeFields, null, s),
        },
    useSession.getState().previous,
    (previous) => useSession.setState({ previous }),
  )
  const vol = useSession.getState().volumeWanted ? (snap.results?.volume ?? null) : null
  wantScene(
    "volumeLoad",
    vol === null ? null : { key: vol.positions, fetch: (s) => loadVolumeScene(c, vol, s) },
    useSession.getState().volume,
    (volume) => useSession.setState({ volume }),
  )
}

/** Load the previous run's fields while a compare view shows them; drop them after. */
export function wantPrevious(on: boolean) {
  useSession.setState({ previousWanted: on })
  const snap = useSession.getState().snapshot
  if (client !== null && snap !== null) loadScenes(client, snap)
}

/** Load the run's volume while a section is drawn; drop it after. */
export function wantVolume(on: boolean) {
  if (useSession.getState().volumeWanted === on) return
  useSession.setState({ volumeWanted: on })
  const snap = useSession.getState().snapshot
  if (client !== null && snap !== null) loadScenes(client, snap)
}

async function refreshOnce(c: SessionClient) {
  const shown = stillShown()
  const res = await c.snapshot()
  // Another study is shown since: this one's reply would bring it back (tabShown asks again).
  if (client !== c || !shown()) return
  if (!res.ok) {
    pushToast({ tone: "error", message: res.error.message, fix: res.error.fix })
    return
  }
  const snap = res.snapshot
  const current = useSession.getState().snapshot
  const order = current === null ? "other-session" : snapshotOrder(current, snap)
  // Replies can overtake each other; never go back to an older state of the same session.
  if (order === "older") return
  const { session, batch } = useSession.getState()
  if (session !== null && session !== snap.session) {
    // A new session (the server restarted): nothing this client followed belongs to it.
    leaveStudy()
    // A batch let go may have changed the study after this snapshot was taken.
    if (batch !== null) refreshAgain = true
  }
  useSession.setState((s) => ({
    snapshot: snap,
    session: snap.session,
    agentTurn: order === "other-session" ? new Set() : agentTurnAfter(s.agentTurn, current, snap),
  }))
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

/** How long to gather an agent's commands that arrive together into one batch. */
const BATCH_GATHER_MS = 30

/** Show a batch at once: reduced motion, or a person is using the app right now. */
const instantPlayback = (): boolean =>
  (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) ||
  Date.now() - lastPersonInput < 1500

let lastPersonInput = 0
/** A person's input ends any playback: what they act on must be the real study. */
export function personActed() {
  lastPersonInput = Date.now()
  stopPlayback()
}

/** End the playback now: its remaining steps never run and every row it hid shows. */
function stopPlayback() {
  const { playing, timers } = useSession.getState()
  if (!playing) return
  timers.clear("step")
  useSession.setState({ playing: false, hiddenRows: new Set() })
}

async function flushBatch() {
  const { batch: b, timers } = useSession.getState()
  useSession.setState({ batch: null })
  if (b === null) return
  await refresh()
  // The study was left meanwhile: its batch is not played over another.
  if (timers.ended()) return
  const after = useSession.getState().snapshot
  if (after === null) return
  const plan = planPlayback(b.before, after, b.entries)
  const act = (step: PlaybackStep) =>
    agentActed({
      author: step.entry.author,
      faces: touchedFaces(
        step.entry,
        step.reveal !== null && findItem(after, step.reveal) ? [step.reveal] : [],
        after,
      ),
      cmd: step.entry.cmd.cmd,
      seq: ++focusSeq,
    })
  const last = plan.steps.at(-1)
  // One playback at a time: a new batch ends the one before it (its rows show at once).
  stopPlayback()
  if (plan.steps.length < 2 || instantPlayback()) {
    if (last) act(last)
    return
  }
  const play = (i: number) => {
    const step = plan.steps[i]
    if (step === undefined) return
    act(step)
    if (step.reveal !== null) {
      const hiddenRows = new Set(useSession.getState().hiddenRows)
      hiddenRows.delete(step.reveal)
      useSession.setState({ hiddenRows })
    }
    if (i < plan.steps.length - 1) {
      timers.set("step", PLAYBACK_STEP_MS, () => play(i + 1))
      return
    }
    useSession.setState({ playing: false })
    settleWorking()
  }
  useSession.setState({ hiddenRows: plan.hidden, playing: true })
  timers.set("step", 0, () => play(0))
}

export function attachClient(c: SessionClient) {
  leaveStudy()
  client?.close()
  client = c
  for (const slot of [
    "geometryLoad",
    "resultLoad",
    "meshLoad",
    "previousLoad",
    "volumeLoad",
  ] as const) {
    const load = useSession.getState()[slot]
    if (load.state === "loading") load.abort.abort()
  }
  useSession.setState({
    capabilities: c.capabilities,
    imports: [],
    snapshot: null,
    geometry: null,
    results: null,
    previous: null,
    mesh: null,
    geometryLoad: NO_LOAD,
    resultLoad: NO_LOAD,
    meshLoad: NO_LOAD,
    previousLoad: NO_LOAD,
    volume: null,
    volumeLoad: NO_LOAD,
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
        if (isPerson(entry.author)) {
          void refresh()
          break
        }
        // An agent's commands that arrive together are one batch, played back step by step.
        const { batch, snapshot, timers } = useSession.getState()
        useSession.setState({
          batch: {
            before: batch === null ? snapshot : batch.before,
            entries: [...(batch?.entries ?? []), entry],
          },
        })
        timers.set("batch", BATCH_GATHER_MS, () => void flushBatch())
        break
      }
      case "study.changed": {
        const at = new Date().toISOString()
        if (e.reason === "open") {
          pushActivity({ kind: "moved", id: nextId("m"), at, direction: "open" })
          void refresh()
          break
        }
        const { reason, by, entries } = e
        pushActivity({ kind: "moved", id: nextId("m"), at, direction: reason, by, entries })
        // Then show what moved: its tree row selected and its faces previewed.
        const here = stillShown()
        void refresh().then(() => {
          if (!here()) return
          const snap = useSession.getState().snapshot
          const row = snap === null ? null : affectedRow(reason, entries, snap)
          if (row !== null)
            useSession.setState((s) => ({ revealed: { row, seq: (s.revealed?.seq ?? 0) + 1 } }))
        })
        break
      }
      case "run.progress": {
        // The cursor's words follow what is happening: a run replaces "changing study settings".
        const focus = useSession.getState().agentFocus
        if (focus !== null && focus.cmd !== "study.run") clearAgentFocus()
        runEvent({ type: "progress", author: e.author, progress: e.progress, at: Date.now() })
        settleWorking()
        break
      }
      case "run.finished":
        queueMicrotask(settleWorking)
        pushActivity({
          kind: "run",
          id: nextId("r"),
          at: new Date().toISOString(),
          by: e.author,
          summary: e.summary,
        })
        // One notice per event: the activity pill says the run finished; no toast as well.
        runEvent({ type: "finished", summary: e.summary })
        void refresh()
        break
      case "run.failed":
        queueMicrotask(settleWorking)
        pushActivity({
          kind: "run-failed",
          id: nextId("f"),
          at: new Date().toISOString(),
          by: e.author,
          error: e.error,
        })
        runEvent({ type: "failed", error: errorForPerson(e.error) })
        notify({
          tone: "error",
          message: `Solve failed: ${e.error.message}`,
          description: e.error.fix,
        })
        void refresh()
        break
      case "run.cancelled": {
        queueMicrotask(settleWorking)
        pushActivity({
          kind: "run-cancelled",
          id: nextId("c"),
          at: new Date().toISOString(),
          by: e.by,
        })
        const kept = useSession.getState().snapshot?.results !== null
        runEvent({ type: "cancelled" })
        notify({ message: runCancelledToast(e.kind, kept) })
        void refresh()
        break
      }
      case "job.ended":
        runEvent({ type: "jobEnded", kind: e.kind })
        settleWorking()
        void refresh()
        break
      case "command.read":
        // An agent only looked: show where (the ghost highlight), without a history row.
        if (!isPerson(e.author))
          agentActed({
            author: e.author,
            faces: e.faces,
            cmd: e.cmd,
            seq: ++focusSeq,
            ...(e.at === undefined ? {} : { at: e.at }),
            ...(e.place === undefined ? {} : { place: e.place }),
          })
        break
      // An agent's view changes move the cursor on too, so its last setup step is not still
      // said while the view changes.
      case "view.set":
      case "selection.set":
        if (!isPerson(e.author))
          agentActed({
            author: e.author,
            faces: e.type === "selection.set" ? e.faces : [],
            cmd: e.type,
            seq: ++focusSeq,
          })
        break
      case "report.show":
        // The page changes under the person (viewer-sync navigates): say who changed it.
        pushActivity({
          kind: "report-shown",
          id: nextId("p"),
          at: new Date().toISOString(),
          by: e.author,
        })
        break
      case "geometry.changed":
      case "selection.rematched":
      case "agents.paused":
      case "agents.connected":
      // A proposal appeared or was answered: the snapshot carries it.
      case "proposal.changed":
      // A review note was added or decided: the snapshot carries the notes, kept out of history.
      case "markups.changed":
      // The part's file changed on disk: the snapshot's `follow` offers the re-import.
      case "part.changed":
      // The company standards file changed: the snapshot's `standards` has the new ones.
      case "standards.changed":
        void refresh()
        break
      // The camera and probe pins are the viewport's (viewer-sync), not the session's.
      case "view.focus":
      case "view.turn":
      case "probe.pinned":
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
  const runRequest = RUN_AREA.has(command.cmd)
  if (runRequest) runEvent({ type: "requested", by: LOCAL_AUTHOR, at: Date.now() })
  const here = stillShown()
  const title = shownTitle()
  const opening: PartImport | null = command.cmd === "geometry.import" ? { tab: shownTab() } : null
  if (opening !== null) useSession.setState((s) => ({ imports: [...s.imports, opening] }))
  const res = resultForPerson(
    await c.execute(command, LOCAL_AUTHOR).finally(() => {
      if (opening !== null)
        useSession.setState((s) => ({ imports: s.imports.filter((i) => i !== opening) }))
    }),
  )
  if (!here()) {
    // Its study was left: the Run area is another's now, so a refusal is said by the study's name.
    if (!res.ok && res.error.code !== "RunCancelled" && (runRequest || opts.quiet !== true))
      pushToast({
        tone: "error",
        message: title === null ? res.error.message : `${title}: ${res.error.message}`,
        fix: res.error.fix,
      })
    return res
  }
  // A Run answered from results the session already had: no job ran and no event says so.
  if (res.ok && command.cmd === "study.run") {
    const answered = Schema.decodeUnknownOption(RunAnsweredSchema)(res.value)
    if (Option.isSome(answered) && answered.value.outcome === "alreadyFresh")
      runEvent({ type: "alreadyFresh", summary: answered.value.summary })
  }
  // A cancelled run is not a failure: the run.cancelled event already said what happened.
  if (!res.ok && res.error.code !== "RunCancelled") {
    if (runRequest || res.error.code === "Busy")
      runEvent({ type: "refused", error: res.error, runRequest })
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

export const dismissRunError = () => runEvent({ type: "dismissed" })
const clearAgentFocus = () => useSession.setState({ agentFocus: null })
