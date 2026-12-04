import {
  type Author,
  type CommandJson,
  type SessionEvent,
  type StudySnapshot,
  hasUnsavedChanges,
} from "@loadpath/contracts"
import { type Session, makeSession } from "@loadpath/session-core"
import { Arbitrary, Effect, FileSystem, Layer, PlatformError, Schema } from "effect"
import { DEMO_CONFIG, MockSessionClient } from "../src/client/mock/mock-session"
import { demoLayer } from "../src/client/mock/demo-layers"
import type { ConnectionStatus, SessionClient } from "../src/client/session-client"
import type { ExecResult } from "../src/protocol/rpc"
import { attachClient, exec, refresh, useSession } from "../src/state/session-store"

/*
 * modelCheck: random orders of what people, agents and the host do, run through the real session
 * core (on the demo's canned mesher and solver) and the web store, checking after every step that
 * the two sources of truth agree. Each live bug the state-machine audit found was a disagreement
 * between two owners, so the invariants compare the store with the session, never a reducer alone.
 */

export const STEPS = [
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
] as const
export type Step = (typeof STEPS)[number]

export const stepsArbitrary = Arbitrary.array(Arbitrary.schema(Schema.Literals(STEPS)), {
  minLength: 3,
  maxLength: 14,
})

const PATH = "/demo/model.loadpath.json"
const claude: Author = { kind: "agent", name: "Claude" }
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

const newServer = (files: Map<string, string>): { session: Session; client: MockSessionClient } => {
  const session = Effect.runSync(
    makeSession(DEMO_CONFIG).pipe(
      Effect.provide(Layer.merge(demoLayer({ runDurationMs: 30 }), slowDisk(files))),
    ),
  )
  return { session, client: new MockSessionClient({ session, agentLatencyMs: 0 }) }
}

/** A violated invariant, with the steps that led to it. */
export class Disagreement extends Error {}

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
    const snap: StudySnapshot = server.session.snapshot()
    const store = useSession.getState()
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
  }
}
