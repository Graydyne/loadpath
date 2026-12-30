import { describe, expect, it } from "@effect/vitest"
import { type OwnTab, type TabView, tabsInOrder } from "@loadpath/contracts"
import { Effect, Result } from "effect"
import {
  NOTHING_PRIVATE,
  type ScriptSpace,
  type Workspace,
  type WorkspaceClient,
  makeSession,
  makeWorkspace,
} from "../src/index.ts"
import { memoryDisk } from "./memory.ts"

/*
 * A tab of a connection's own (RPC ownTab): how `loadpath run` works in the app. The tab in front
 * stays in front and is never written, a script run again takes its tab again, many scripts do not
 * pile up tabs, and what a person changed is theirs to keep.
 */

const maya = { kind: "human", name: "Maya" } as const
const agent = { kind: "agent", name: "command line" } as const

const newWorkspace = Effect.gen(function* () {
  const disk = memoryDisk()
  const make = (space?: ScriptSpace) =>
    makeSession({
      workDir: space?.folder ?? "/study",
      scratchDir: "/scratch",
      sweepLimit: space?.sweepLimit ?? 25,
      allowedRoots: space?.writes ?? [],
      samplesDir: "/no-samples",
      recovery: null,
      privacy: () => NOTHING_PRIVATE,
    }).pipe(Effect.provide(disk.layer))
  const first = yield* make()
  const run = Effect.runPromiseWith(yield* Effect.context())
  return makeWorkspace({
    first,
    tabs: { open: (space) => run(make(space)), closedDir: "/closed" },
  })
})

const script = (file: string): OwnTab => ({
  author: agent,
  script: { file, writes: [], sweepLimit: 25 },
  show: false,
})

/** The tab given, or the test's failure. */
const own = async (client: WorkspaceClient, ask: OwnTab): Promise<TabView> => {
  const answer = await client.ownTab(ask)
  if (Result.isFailure(answer)) throw new Error(answer.failure.message)
  return answer.success
}
const ids = (w: Workspace) => tabsInOrder(w.tabs()).map((t) => t.id)
const titles = (w: Workspace) => tabsInOrder(w.tabs()).map((t) => t.title)

/** Run a script that names its study, as `loadpath run` does: connect, work, disconnect. */
const runScript = async (w: Workspace, file: string, name = file) => {
  const client = w.connect()
  const tab = await own(client, script(file))
  await client.execute({ cmd: "study.set", name }, agent)
  client.close()
  return tab
}

const inWorkspace = (name: string, test: (w: Workspace) => Promise<void>) =>
  it.effect(name, () =>
    Effect.gen(function* () {
      const w = yield* newWorkspace
      yield* Effect.promise(() => test(w))
    }),
  )

describe("a script's own tab", () => {
  inWorkspace("opens behind the shown tab, which stays shown and unchanged", async (w) => {
    await w.execute({ cmd: "study.set", name: "Maya's bracket" }, maya)
    const before = w.shown().snapshot()
    await runScript(w, "/work/variant-a.json", "Variant")
    expect(w.tabs().shown.id).toBe("tab-1")
    expect(w.shown().snapshot()).toEqual(before)
    expect(titles(w)).toEqual(["Maya's bracket", "variant-a"])
    expect(tabsInOrder(w.tabs()).map((t) => t.holds)).toEqual(["study", "script"])
    expect(w.sessions()[1]?.snapshot().name).toBe("Variant")
  })

  inWorkspace("is taken again, in its place, when the script runs again", async (w) => {
    await runScript(w, "/work/a.json", "First")
    await runScript(w, "/work/b.json")
    await runScript(w, "/work/a.json", "Second")
    expect(titles(w)).toEqual(["Untitled study", "a", "b"])
    // A fresh study each time, as a run without the app has.
    expect(w.sessions()[1]?.snapshot()).toMatchObject({ name: "Second" })
  })

  inWorkspace("stays shown when the person is watching it and the script runs again", async (w) => {
    const first = await runScript(w, "/work/a.json", "First")
    await w.execute({ cmd: "tab.switch", tab: first.id }, maya)
    await runScript(w, "/work/a.json", "Second")
    expect(w.tabs().shown.title).toBe("a")
    expect(w.shown().snapshot().name).toBe("Second")
  })

  inWorkspace("keeps the last three scripts' tabs, however many run", async (w) => {
    for (let n = 1; n <= 12; n++) await runScript(w, `/work/variant-${n}.json`)
    expect(titles(w)).toEqual(["Untitled study", "variant-10", "variant-11", "variant-12"])
  })

  inWorkspace("is never the one in front, nor one still running, that gives way", async (w) => {
    const watched = await runScript(w, "/work/watched.json")
    await w.execute({ cmd: "tab.switch", tab: watched.id }, maya)
    const busy = w.connect()
    await own(busy, script("/work/busy.json"))
    for (let n = 1; n <= 5; n++) await runScript(w, `/work/v${n}.json`)
    expect(titles(w)).toEqual(["Untitled study", "watched", "busy", "v5"])
    // The same script started twice at once: each run has a tab.
    await runScript(w, "/work/busy.json")
    expect(titles(w).filter((t) => t === "busy")).toHaveLength(2)
    busy.close()
  })

  inWorkspace("becomes the person's own once they change it", async (w) => {
    const tab = await runScript(w, "/work/a.json", "From the script")
    expect(tabsInOrder(w.tabs())[1]?.unsaved).toBe(false)
    expect(w.kept().map((t) => t.id)).toEqual(["tab-1"])
    await w.execute({ cmd: "tab.switch", tab: tab.id }, maya)
    await w.execute({ cmd: "study.set", name: "Maya's now" }, maya)
    expect(w.tabs().shown.unsaved).toBe(true)
    expect(w.kept().map((t) => t.id)).toEqual(["tab-1", tab.id])
    await runScript(w, "/work/a.json", "Again")
    for (let n = 1; n <= 5; n++) await runScript(w, `/work/v${n}.json`)
    expect(w.sessions()[1]?.snapshot().name).toBe("Maya's now")
  })

  inWorkspace("closed by the person, takes no further command anywhere", async (w) => {
    const client = w.connect()
    const tab = await own(client, script("/work/a.json"))
    await w.execute({ cmd: "tab.close", tab: tab.id, discard: true }, maya)
    const reply = await client.execute({ cmd: "study.set", name: "Oops" }, agent)
    expect(reply.ok === false && reply.error.code).toBe("TabNotFound")
    expect(w.shown().snapshot().name).toBeNull()
  })

  inWorkspace("is free for the next run when its command was stopped as it opened", async (w) => {
    for (let n = 1; n <= 5; n++) {
      const client = w.connect()
      const opening = client.ownTab(script(`/work/v${n}.json`))
      client.close()
      expect(Result.isFailure(await opening)).toBe(true)
    }
    expect(ids(w)).toHaveLength(4)
  })

  inWorkspace("cannot switch, open or close tabs", async (w) => {
    const client = w.connect()
    await own(client, script("/work/a.json"))
    for (const command of [{ cmd: "tab.switch", tab: "tab-1" }, { cmd: "tab.open" }]) {
      const reply = await client.execute(command, agent)
      expect(reply.ok === false && reply.error.code).toBe("NoTabs")
    }
    expect(ids(w)).toEqual(["tab-1", "tab-2"])
  })

  inWorkspace("is refused while the person has paused agents, opening nothing", async (w) => {
    await w.execute({ cmd: "agents.pause", paused: true }, maya)
    const answer = await w.connect().ownTab(script("/work/a.json"))
    expect(Result.isFailure(answer) && answer.failure._tag).toBe("AgentsPaused")
    expect(ids(w)).toEqual(["tab-1"])
  })

  inWorkspace("is shown in an app opened for it, unless a study is in front", async (w) => {
    await own(w.connect(), { ...script("/work/a.json"), show: true })
    expect(w.tabs().shown.title).toBe("a")
    await w.execute({ cmd: "study.set", name: "Maya's" }, maya)
    await own(w.connect(), { ...script("/work/b.json"), show: true })
    expect(w.tabs().shown.title).not.toBe("b")
  })
})

describe("an agent's own tab", () => {
  inWorkspace("is an ordinary one behind the shown tab, and it can still switch", async (w) => {
    const client = w.connect()
    const tab = await own(client, { author: agent, script: null, show: false })
    await client.execute({ cmd: "study.set", name: "Agent's" }, agent)
    expect(w.tabs().shown.id).toBe("tab-1")
    expect(w.kept().map((t) => t.id)).toEqual(["tab-1", tab.id])
    await w.execute({ cmd: "tab.close", tab: tab.id, discard: true }, maya)
    expect((await client.execute({ cmd: "study.set", name: "Oops" }, agent)).ok).toBe(false)
    expect((await client.execute({ cmd: "tab.switch", tab: "tab-1" }, agent)).ok).toBe(true)
    expect((await client.execute({ cmd: "study.set", name: "Asked" }, agent)).ok).toBe(true)
  })
})
