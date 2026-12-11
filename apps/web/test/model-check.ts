import {
  type Author,
  type CommandJson,
  type SessionEvent,
  type StudyApplied,
  type StudySnapshot,
  type TabId,
  hasUnsavedChanges,
  tabsInOrder,
} from "@loadpath/contracts"
import { type Session, type Workspace, makeSession, makeWorkspace } from "@loadpath/session-core"
import { Arbitrary, Effect, FileSystem, Layer, PlatformError, Schema } from "effect"
import { DEMO_CONFIG, MockSessionClient } from "../src/client/mock/mock-session"
import { demoLayer } from "../src/client/mock/demo-layers"
import type { ConnectionStatus, SessionClient } from "../src/client/session-client"
import type { ExecResult } from "../src/protocol/rpc"
import { attachClient, exec, refresh, useSession } from "../src/state/session-store"
import { draftScene } from "../src/lib/draft-preview"
import { useUi } from "../src/state/ui-store"

/*
 * modelCheck: random orders of what people, agents and the host do, run through the real session
 * core (on the demo's canned mesher and solver) and the web store, checking after every step that
 * the two sources of truth agree. Each live bug the state-machine audit found was a disagreement
 * between two owners, so the invariants compare the store with the session, never a reducer alone.
 * The session is the first tab of a workspace; the tab steps open, close and switch other tabs
 * around it, and the invariants check that every session no tab shows has ended.
 */

const STEPS = [
  "personEdit",
  "agentEdit",
  "personRun",
  "agentRun",
  "agentSweep",
  "cancel",
  "save",
  "personImport",
  "reconnect",
  "restart",
  "settle",
  "agentPropose",
  "personAccept",
  "personReject",
  "agentAnswers",
  "personDrafts",
  "personCancels",
  "personPicksDirection",
  "agentOpensTab",
  "closeTwice",
  "closeWhileOpening",
  "switchWhileClosing",
] as const
export type Step = (typeof STEPS)[number]

export const stepsArbitrary = Arbitrary.array(Arbitrary.schema(Schema.Literals(STEPS)), {
  minLength: 3,
  maxLength: 14,
})

const PATH = "/demo/model.loadpath.json"
const claude: Author = { kind: "agent", name: "Claude" }
const maya: Author = { kind: "human", name: "Maya" }
const SETUP: readonly CommandJson[] = [
  { cmd: "geometry.import", path: "l-bracket.step" },
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "support.add", kind: "fixed", target: "hole1" },
  { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
]

const macrotask = () => new Promise<void>((r) => setTimeout(r, 0))
const microtasks = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve()
}

/** A disk whose writes take a macrotask, so commands can land while a save is in flight. */
const slowDisk = (files: Map<string, string>) =>
  Layer.succeed(
    FileSystem.FileSystem,
    FileSystem.makeNoop({
      makeDirectory: () => Effect.void,
      remove: () => Effect.void,
      writeFile: (path, bytes) =>
        Effect.promise(macrotask).pipe(
          Effect.andThen(Effect.sync(() => void files.set(path, new TextDecoder().decode(bytes)))),
        ),
      readFileString: (path) => {
        const text = files.get(path)
        return text === undefined
          ? Effect.fail(
              PlatformError.systemError({
                _tag: "NotFound",
                module: "FileSystem",
                method: "readFileString",
                pathOrDescriptor: path,
              }),
            )
          : Effect.succeed(text)
      },
    }),
  )

interface Server {
  /** The first tab's session, which the web store follows. */
  readonly session: Session
  readonly client: MockSessionClient
  readonly workspace: Workspace
  /** The first tab's id: the tab steps never close it. */
  readonly first: TabId
  /** Every session the workspace was given, open or closed. */
  readonly made: Session[]
}

const newServer = (files: Map<string, string>): Server => {
  const made: Session[] = []
  const open = () => {
    // oxlint-disable-next-line no-restricted-properties -- the demo's layers are in memory
    const session = Effect.runSync(
      makeSession(DEMO_CONFIG).pipe(
        Effect.provide(Layer.merge(demoLayer({ runDurationMs: 30 }), slowDisk(files))),
      ),
    )
    made.push(session)
    return session
  }
  const session = open()
  const workspace = makeWorkspace({
    first: session,
    tabs: { open: async () => open(), closedDir: "/demo/closed" },
  })
  return {
    session,
    client: new MockSessionClient({ session, agentLatencyMs: 0 }),
    workspace,
    first: workspace.tabs().shown.id,
    made,
  }
}

/** A violated invariant, with the steps that led to it. */
class Disagreement extends Error {}

/** The ids of the history the study file holds. */
const fileHistory = (text: string): string =>
  JSON.stringify((JSON.parse(text) as { history: { id: string }[] }).history.map((h) => h.id))

/** Run `steps` and check every invariant after each one; throws a Disagreement on the first. */
export async function modelCheck(steps: readonly Step[]): Promise<void> {
  const files = new Map<string, string>()
  let server = newServer(files)
  const statusListeners = new Set<(s: ConnectionStatus) => void>()
  const listeners = new Set<(e: SessionEvent) => void>()
  let offEvents = server.client.subscribe((e) => listeners.forEach((l) => l(e)))
  const client: SessionClient = {
    capabilities: server.client.capabilities,
    tabs: null,
    projects: null,
    recovery: server.client.recovery,
    execute: (cmd, author) => server.client.execute(cmd, author),
    snapshot: () => server.client.snapshot(),
    subscribe: (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    fetchBlob: (id, dtype, signal) => server.client.fetchBlob(id, dtype, signal),
    onStatus: (l) => {
      statusListeners.add(l)
      l({ state: "connected", url: "ws://model" })
      return () => statusListeners.delete(l)
    },
    reconnect: () => undefined,
    close: () => undefined,
  }

  const pending = new Set<Promise<unknown>>()
  // Values only a panel's draft has held: OK was never pressed, so the session never sees them.
  const drafted = new Set<string>()
  useUi.setState(useUi.getInitialState(), true)
  let runRequests = 0
  let saves = 0
  let counter = 0
  const trace: string[] = []
  const fail = (what: string): never => {
    throw new Disagreement(`${what}\n  after: ${trace.join(" → ")}`)
  }
  const replied = (r: ExecResult) => {
    if (!r.ok && r.error.code === "InternalError")
      fail(`a command failed inside: ${r.error.message}`)
  }
  const track = (p: Promise<ExecResult>, kind: "run" | "save" | "other" = "other") => {
    if (kind === "run") runRequests += 1
    if (kind === "save") saves += 1
    const done = p.then(replied).finally(() => {
      if (kind === "run") runRequests -= 1
      if (kind === "save") saves -= 1
      pending.delete(done)
    })
    pending.add(done)
  }
  const settle = async () => {
    while (pending.size > 0 || server.session.snapshot().run.state === "busy") {
      await Promise.all(pending)
      await macrotask()
    }
    await refresh()
    await macrotask()
  }

  // Displayed progress per run this client follows: it must never go back within one job.
  let lastProgress = -1
  let wentBack: string | null = null
  const offStore = useSession.subscribe((s) => {
    const run = s.run
    if (run.state !== "running" || run.progress === null) {
      if (run.state !== "running") lastProgress = -1
      return
    }
    const now = run.progress.progress.overall
    // Recorded, not thrown: this runs inside the session's event delivery, which catches throws.
    if (now < lastProgress) wentBack ??= `progress went back from ${lastProgress} to ${now}`
    lastProgress = now
  })

  const check = (quiet: boolean) => {
    if (wentBack !== null) fail(wentBack)
    // The tab list and the sessions behind it change together: reading the tabs never fails.
    let tabs: readonly TabId[] = []
    try {
      tabs = tabsInOrder(server.workspace.tabs()).map((t) => t.id)
    } catch (error) {
      fail(`the tab list names a tab with no session: ${String(error)}`)
    }
    if (new Set(tabs).size !== tabs.length) fail(`a tab is listed twice: ${tabs.join(", ")}`)
    if (quiet) {
      // Once quiet, a session is live exactly while a tab shows it.
      const shown = new Set(server.workspace.sessions())
      if (!shown.has(server.session)) fail("the first tab, which the store follows, was closed")
      for (const session of server.made) {
        const live = session.life() === "live"
        if (live && !shown.has(session)) fail("a session no tab shows is still live")
        if (!live && shown.has(session)) fail("a tab shows a session that has ended")
      }
    }
    const snap: StudySnapshot = server.session.snapshot()
    const store = useSession.getState()
    // A waiting proposal belongs to the study shown: had proposing (or anything since) changed the
    // setup without dropping it, the study would no longer be the one it was made against.
    const proposal = snap.proposal
    if (proposal?.status.state === "pending" && proposal.revision !== snap.revision)
      fail(
        `proposal ${proposal.id} waits on revision ${proposal.revision}, the study is ${snap.revision}`,
      )
    // Only a person approves: every approved entry is an agent's, approved by a person.
    for (const h of snap.history)
      if (
        h.approvedBy !== undefined &&
        (h.author.kind !== "agent" || h.approvedBy.kind !== "human")
      )
        fail(`${h.id} is approved by ${h.approvedBy.name} for ${h.author.name}`)
    // A panel's draft is the panel's alone until OK: no history entry or item ever holds it.
    for (const value of drafted)
      if (
        snap.history.some((h) => JSON.stringify(h.cmd).includes(value)) ||
        snap.items.some((i) => JSON.stringify(i.command).includes(value))
      )
        fail(`the draft value ${value} reached the session without OK`)
    // A direction picked on the part is the panel's too: no agent here sends one, so a
    // reference in the session can only be a pick that leaked without OK.
    if (
      snap.history.some((h) => /"(normal|along)":/.test(JSON.stringify(h.cmd))) ||
      snap.items.some((i) => /"(normal|along)":/.test(JSON.stringify(i.command)))
    )
      fail("a direction picked on the part reached the session without OK")
    // A draft replaces only an item the study shown still has.
    const mode = useUi.getState().mode
    if (mode.kind === "editing" && mode.draft !== undefined && store.snapshot) {
      const hidden = draftScene(store.snapshot, mode.draft)?.hidden ?? null
      if (hidden !== null && !store.snapshot.items.some((i) => i.id === hidden))
        fail(`the draft hides ${hidden}, which the study does not have`)
    }
    // The store's run is going only while the session's job is, or a request awaits its reply.
    if (store.run.state === "running" && snap.run.state === "idle" && runRequests === 0)
      fail("the store's run is running, but the session is idle and no request is waiting")
    // "Unsaved" is exactly "the file lacks what the study holds".
    const text = files.get(PATH)
    if (snap.file === PATH && saves === 0 && text !== undefined) {
      const lacks = fileHistory(text) !== JSON.stringify(snap.history.map((h) => h.id))
      if (hasUnsavedChanges(snap) !== lacks)
        fail(
          `unsaved is ${hasUnsavedChanges(snap)}, but the file ${lacks ? "lacks" : "holds"} the study`,
        )
    }
    // Once quiet, the store shows the session's own latest snapshot.
    if (quiet) {
      const shown = store.snapshot
      if (shown?.session !== snap.session || shown.version !== snap.version)
        fail(
          `the store shows ${shown?.session}@${shown?.version}, the session is ${snap.session}@${snap.version}`,
        )
    }
  }

  /** A tab besides the first, opened now if there is none. */
  const otherTab = async (): Promise<TabId> => {
    const others = () =>
      tabsInOrder(server.workspace.tabs())
        .map((t) => t.id)
        .filter((id) => id !== server.first)
    const there = others().at(-1)
    if (there !== undefined) return there
    replied(await server.workspace.execute({ cmd: "tab.open" }, claude))
    const opened = others().at(-1)
    return opened ?? fail("tab.open opened no tab")
  }
  const closeTab = (tab: TabId, author: Author) =>
    server.workspace.execute({ cmd: "tab.close", tab, discard: true }, author)

  const setUp = async () => {
    for (const cmd of SETUP) replied(await exec(cmd, { quiet: true }))
  }

  attachClient(client)
  try {
    await refresh()
    await setUp()
    for (const step of steps) {
      trace.push(step)
      counter += 1
      switch (step) {
        case "personEdit":
          track(
            exec(
              { cmd: "mesh.set", size: `${(2 + counter / 100).toFixed(2)} mm` },
              { quiet: true },
            ),
          )
          break
        case "agentEdit":
          track(
            server.client.execute(
              { cmd: "item.update", id: "load-1", patch: { value: `${500 + counter} N` } },
              claude,
            ),
          )
          break
        case "personRun":
          track(exec({ cmd: "study.run" }, { quiet: true }), "run")
          break
        case "agentRun":
          track(server.client.execute({ cmd: "study.run" }, claude))
          break
        case "agentSweep":
          track(
            server.client.execute(
              {
                cmd: "study.sweep",
                parameter: { item: "load-1", field: "value" },
                values: ["400 N", "600 N", "800 N"],
              },
              claude,
            ),
          )
          break
        case "cancel":
          track(exec({ cmd: "study.cancel" }, { quiet: true }))
          break
        case "save":
          track(exec({ cmd: "study.save", path: PATH }, { quiet: true }), "save")
          break
        case "personImport":
          track(exec({ cmd: "geometry.import", path: "l-bracket.step" }, { quiet: true }))
          break
        case "reconnect":
          for (const l of statusListeners)
            l({ state: "reconnecting", url: "x", attempt: 1, retryAt: 0 })
          for (const l of statusListeners) l({ state: "connected", url: "ws://model" })
          break
        case "restart":
          // `loadpath serve` stopped and started again: a new session on the same disk.
          await settle()
          offEvents()
          server.client.close()
          await Promise.all(server.workspace.sessions().map((s) => s.end()))
          server = newServer(files)
          offEvents = server.client.subscribe((e) => listeners.forEach((l) => l(e)))
          for (const l of statusListeners)
            l({ state: "reconnecting", url: "x", attempt: 1, retryAt: 0 })
          for (const l of statusListeners) l({ state: "connected", url: "ws://model" })
          await setUp()
          break
        case "settle":
          await settle()
          break
        case "agentPropose":
          track(
            server.client.execute(
              {
                cmd: "study.apply",
                commands: [
                  { cmd: "item.update", id: "load-1", patch: { value: `${700 + counter} N` } },
                ],
                propose: true,
              },
              claude,
            ),
          )
          break
        case "personAccept": {
          // The person accepts the proposal they see; the session applies exactly its commands.
          const shown = useSession.getState().snapshot?.proposal
          if (shown?.status.state !== "pending") break
          track(
            exec({ cmd: "proposal.accept", id: shown.id }, { quiet: true }).then((r) => {
              if (r.ok) {
                const applied = (r.value as StudyApplied).applied.map((a) => a.entry.cmd)
                if (JSON.stringify(applied) !== JSON.stringify(shown.commands))
                  fail(`accepting ${shown.id} applied other commands than it showed`)
              } else if (r.error.code !== "ProposalStale" && r.error.code !== "Busy")
                fail(`accepting ${shown.id} failed with ${r.error.code}`)
              return r
            }),
          )
          break
        }
        case "personReject": {
          const shown = useSession.getState().snapshot?.proposal
          if (shown?.status.state !== "pending") break
          track(
            exec({ cmd: "proposal.reject", id: shown.id, reason: "Not that." }, { quiet: true }),
          )
          break
        }
        case "agentAnswers": {
          // An agent may never answer a proposal, its own or another's.
          const id = server.session.snapshot().proposal?.id ?? "p-1"
          for (const cmd of ["proposal.accept", "proposal.reject"] as const)
            track(
              server.client.execute({ cmd, id }, claude).then((r) => {
                if (r.ok) fail(`an agent's ${cmd} was applied`)
                return r
              }),
            )
          break
        }
        case "personDrafts": {
          // The person edits Force-1 in its panel: the draft is drawn, nothing is sent.
          const value = `${9000 + counter} N`
          drafted.add(value)
          useUi.getState().openEditor({ kind: "load", target: { edit: "load-1" } }, [])
          useUi.getState().setDraft({
            command: { cmd: "item.update", id: "load-1", patch: { value } },
            faces: [],
          })
          break
        }
        case "personCancels":
          useUi.getState().closeEditor()
          break
        case "personPicksDirection": {
          // The person sets Force-1 normal to a face by clicking it: drawn, nothing sent.
          const g = useSession.getState().snapshot?.geometry
          const face = g?.status === "loaded" ? g.faces[counter % g.faces.length]?.id : undefined
          const ui = useUi.getState()
          if (ui.mode.kind !== "editing")
            ui.openEditor({ kind: "load", target: { edit: "load-1" } }, [])
          useUi.getState().setReference({ by: "normal", tokens: [], picking: true })
          if (face !== undefined) useUi.getState().pickReference(face, [0, 0, 0])
          break
        }
        case "agentOpensTab":
          track(server.workspace.execute({ cmd: "tab.open" }, claude))
          break
        case "closeTwice": {
          // ⌘W twice, or the person and an agent at once: the tab closes, and is parked, once.
          const tab = await otherTab()
          const both = Promise.all([closeTab(tab, maya), closeTab(tab, claude)])
          track(
            both.then(([a, b]) => {
              if (a.ok && b.ok) fail(`${tab} was closed twice`)
              return a.ok ? b : a
            }),
          )
          break
        }
        case "closeWhileOpening": {
          const tab = await otherTab()
          track(server.workspace.execute({ cmd: "tab.open" }, claude))
          track(closeTab(tab, maya))
          break
        }
        case "switchWhileClosing": {
          const tab = await otherTab()
          track(closeTab(tab, maya))
          track(server.workspace.execute({ cmd: "tab.switch", tab }, claude))
          break
        }
      }
      // Microtasks only: a step's slow work (a file write, a run's next stage) is still in flight
      // when the next step lands, as it would be when a person and an agent act together.
      await microtasks()
      check(false)
    }
    await settle()
    trace.push("(end)")
    check(true)
  } finally {
    offStore()
    offEvents()
    server.client.close()
    await Promise.all(server.made.map((s) => s.end()))
  }
}
