import { describe, expect, it } from "@effect/vitest"
import {
  type CommandResult,
  type TabsView,
  type UpdateView,
  tabsInOrder,
  TabsViewSchema,
} from "@loadpath/contracts"
import { Effect, Result, Schema } from "effect"
import {
  type AppHost,
  NOTHING_PRIVATE,
  type Session,
  type Workspace,
  makeSession,
  makeWorkspace,
  tabTitle,
} from "../src/index.ts"
import { memoryDisk } from "./memory.ts"

/*
 * Study tabs at the workspace's boundary: each tab is its own session; the workspace answers the
 * tab.* commands, routes every other command to a connection's tab, and keeps a closed tab so it
 * can be reopened as it was.
 */

const maya = { kind: "human", name: "Maya" } as const
const claude = { kind: "agent", name: "Claude" } as const

/** A workspace whose sessions share one in-memory disk, as tabs share the machine's. */
const newWorkspace = Effect.gen(function* () {
  const disk = memoryDisk()
  const make = makeSession({
    workDir: "/study",
    scratchDir: "/scratch",
    sweepLimit: 25,
    allowedRoots: [],
    samplesDir: "/no-samples",
    recovery: null,
    privacy: () => NOTHING_PRIVATE,
  }).pipe(Effect.provide(disk.layer))
  const first = yield* make
  const run = Effect.runPromiseWith(yield* Effect.context())
  return makeWorkspace({
    first,
    tabs: { open: () => run(make), closedDir: "/closed" },
  })
})

const ok = async (reply: Promise<CommandResult>) => {
  const r = await reply
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`)
  return r.value
}
const tabsOf = async (reply: Promise<CommandResult>) =>
  Schema.decodeUnknownSync(TabsViewSchema)(await ok(reply))
const ids = (view: TabsView) => tabsInOrder(view).map((t) => t.id)

const send = (w: Workspace, command: unknown, author: unknown = maya) => w.execute(command, author)

describe("study tabs", () => {
  it.effect("start with one shown tab, and open new ones to the right of the shown one", () =>
    Effect.gen(function* () {
      const w = yield* newWorkspace
      expect(ids(w.tabs())).toEqual(["tab-1"])
      expect(w.tabs().shown.title).toBe("Untitled study")
      yield* Effect.promise(() => tabsOf(send(w, { cmd: "tab.open" })))
      yield* Effect.promise(() => tabsOf(send(w, { cmd: "tab.switch", tab: "tab-1" })))
      const view = yield* Effect.promise(() => tabsOf(send(w, { cmd: "tab.open" })))
      expect(ids(view)).toEqual(["tab-1", "tab-3", "tab-2"])
      expect(view.shown.id).toBe("tab-3")
    }),
  )

  it.effect("keep each tab's study apart", () =>
    Effect.gen(function* () {
      const w = yield* newWorkspace
      yield* Effect.promise(() => ok(send(w, { cmd: "study.set", name: "Bracket" })))
      yield* Effect.promise(() => tabsOf(send(w, { cmd: "tab.open" })))
      yield* Effect.promise(() => ok(send(w, { cmd: "study.set", name: "Hook" })))
      const [one, two] = w.sessions()
      expect(one?.snapshot().name).toBe("Bracket")
      expect(two?.snapshot().name).toBe("Hook")
      expect(tabsInOrder(w.tabs()).map((t) => t.title)).toEqual(["Bracket", "Hook"])
      // Each tab is its own session, so a snapshot from another tab replaces what a client held.
      expect(one?.snapshot().session).not.toBe(two?.snapshot().session)
    }),
  )

  it.effect(
    "show unsaved changes, and refuse to close such a tab unless told to discard them",
    () =>
      Effect.gen(function* () {
        const w = yield* newWorkspace
        yield* Effect.promise(() => tabsOf(send(w, { cmd: "tab.open" })))
        yield* Effect.promise(() => ok(send(w, { cmd: "mesh.set", size: "fine" })))
        expect(w.tabs().shown.unsaved).toBe(true)
        const refused = yield* Effect.promise(() => send(w, { cmd: "tab.close", tab: "tab-2" }))
        expect(refused.ok).toBe(false)
        if (!refused.ok) expect(refused.error.code).toBe("TabUnsaved")
        const closed = yield* Effect.promise(() =>
          tabsOf(send(w, { cmd: "tab.close", tab: "tab-2", discard: true })),
        )
        expect(ids(closed)).toEqual(["tab-1"])
        expect(closed.canReopen).toBe(true)
      }),
  )

  it.effect("reopen a closed tab where it was, with its unsaved changes", () =>
    Effect.gen(function* () {
      const w = yield* newWorkspace
      yield* Effect.promise(() => tabsOf(send(w, { cmd: "tab.open" })))
      yield* Effect.promise(() => ok(send(w, { cmd: "study.set", name: "Hook" })))
      yield* Effect.promise(() => tabsOf(send(w, { cmd: "tab.open" })))
      yield* Effect.promise(() =>
        tabsOf(send(w, { cmd: "tab.close", tab: "tab-2", discard: true })),
      )
      const view = yield* Effect.promise(() => tabsOf(send(w, { cmd: "tab.reopen" })))
      expect(ids(view)).toEqual(["tab-1", "tab-4", "tab-3"])
      expect(view.shown).toMatchObject({ id: "tab-4", title: "Hook", unsaved: true })
      expect(view.canReopen).toBe(false)
      const again = yield* Effect.promise(() => send(w, { cmd: "tab.reopen" }))
      expect(again.ok === false && again.error.code).toBe("NothingToReopen")
    }),
  )

  it.effect("show the most recently used tab when the shown one closes, as VS Code does", () =>
    Effect.gen(function* () {
      const w = yield* newWorkspace
      yield* Effect.promise(() => tabsOf(send(w, { cmd: "tab.open" })))
      yield* Effect.promise(() => tabsOf(send(w, { cmd: "tab.open" })))
      yield* Effect.promise(() => tabsOf(send(w, { cmd: "tab.switch", tab: "tab-1" })))
      yield* Effect.promise(() => tabsOf(send(w, { cmd: "tab.switch", tab: "tab-3" })))
      // Each opened right of the tab shown then; the most recently used order is 3, 1, 2.
      expect(ids(w.tabs())).toEqual(["tab-1", "tab-2", "tab-3"])
      const view = yield* Effect.promise(() => tabsOf(send(w, { cmd: "tab.close", tab: "tab-3" })))
      expect(view.shown.id).toBe("tab-1")
    }),
  )

  it.effect("replace the last tab with an empty one instead of leaving none", () =>
    Effect.gen(function* () {
      const w = yield* newWorkspace
      yield* Effect.promise(() => ok(send(w, { cmd: "study.set", name: "Bracket" })))
      const view = yield* Effect.promise(() =>
        tabsOf(send(w, { cmd: "tab.close", tab: "tab-1", discard: true })),
      )
      expect(ids(view)).toEqual(["tab-2"])
      expect(view.shown.title).toBe("Untitled study")
    }),
  )

  it.effect("end a closed tab's session, and the lobby's blank tab a study replaces", () =>
    Effect.gen(function* () {
      const w = yield* newWorkspace
      const first = w.shown()
      yield* Effect.promise(() => ok(send(w, { cmd: "study.set", name: "Hook" })))
      yield* Effect.promise(() =>
        ok(send(w, { cmd: "study.save", path: "/study/hook.loadpath.json" })),
      )
      yield* Effect.promise(() => tabsOf(send(w, { cmd: "tab.close", tab: "tab-1" })))
      expect(first.life()).toBe("ended")
      // The last tab gave way to a blank one, which a study opened from it replaces.
      const blank = w.shown()
      yield* Effect.promise(() =>
        tabsOf(send(w, { cmd: "tab.open", path: "/study/hook.loadpath.json" })),
      )
      expect(blank.life()).toBe("ended")
      expect(w.sessions().map((s) => s.life())).toEqual(["live"])
      const late = yield* Effect.promise(() => blank.execute({ cmd: "study.set", name: "X" }, maya))
      expect(late.ok === false && late.error.code).toBe("SessionEnded")
    }),
  )

  it.effect("close a tab closed twice at once only once, so it reopens once", () =>
    Effect.gen(function* () {
      const w = yield* newWorkspace
      yield* Effect.promise(() => tabsOf(send(w, { cmd: "tab.open" })))
      const close = { cmd: "tab.close", tab: "tab-2", discard: true }
      // ⌘W pressed twice, or the person and an agent at the same moment.
      const [a, b] = yield* Effect.promise(() =>
        Promise.all([send(w, close), send(w, close, claude)]),
      )
      expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1)
      const refused = a.ok ? b : a
      expect(refused.ok === false && refused.error.code).toBe("TabNotFound")
      yield* Effect.promise(() => tabsOf(send(w, { cmd: "tab.reopen" })))
      const again = yield* Effect.promise(() => send(w, { cmd: "tab.reopen" }))
      expect(again.ok === false && again.error.code).toBe("NothingToReopen")
      expect(ids(w.tabs())).toHaveLength(2)
    }),
  )

  it.effect("close the last tab twice at once, leaving one blank tab and no stray session", () =>
    Effect.gen(function* () {
      const w = yield* newWorkspace
      const close = { cmd: "tab.close", tab: "tab-1", discard: true }
      yield* Effect.promise(() => Promise.all([send(w, close), send(w, close)]))
      expect(ids(w.tabs())).toHaveLength(1)
      expect(w.sessions().map((s) => s.life())).toEqual(["live"])
    }),
  )

  it.effect("move a tab, and refuse ids that are not open", () =>
    Effect.gen(function* () {
      const w = yield* newWorkspace
      yield* Effect.promise(() => tabsOf(send(w, { cmd: "tab.open" })))
      const moved = yield* Effect.promise(() =>
        tabsOf(send(w, { cmd: "tab.move", tab: "tab-2", to: 0 })),
      )
      expect(ids(moved)).toEqual(["tab-2", "tab-1"])
      expect(moved.shown.id).toBe("tab-2")
      const missing = yield* Effect.promise(() => send(w, { cmd: "tab.switch", tab: "tab-9" }))
      expect(missing.ok === false && missing.error.code).toBe("TabNotFound")
      const malformed = yield* Effect.promise(() => send(w, { cmd: "tab.switch", tab: "two" }))
      expect(malformed.ok === false && malformed.error.code).toBe("InvalidCommand")
    }),
  )

  it.effect("keep an agent on the tab it switched to while the person shows another", () =>
    Effect.gen(function* () {
      const w = yield* newWorkspace
      const app = w.connect()
      app.viewer({ cameraTouched: false })
      const agent = w.connect()
      yield* Effect.promise(() => tabsOf(app.execute({ cmd: "tab.open" }, maya)))
      // Before it picks a tab, an agent works on the one the app shows.
      expect(agent.session()).toBe(w.shown())
      yield* Effect.promise(() =>
        tabsOf(agent.execute({ cmd: "tab.switch", tab: "tab-2" }, claude)),
      )
      yield* Effect.promise(() => tabsOf(app.execute({ cmd: "tab.switch", tab: "tab-1" }, maya)))
      yield* Effect.promise(() => ok(agent.execute({ cmd: "study.set", name: "Agent's" }, claude)))
      expect(app.session()).toBe(w.shown())
      expect(w.sessions()[1]?.snapshot().name).toBe("Agent's")
      expect(w.sessions()[0]?.snapshot().name).toBe(null)
    }),
  )

  it.effect("move an app's connection, and its events, to the tab an agent shows", () =>
    Effect.gen(function* () {
      const w = yield* newWorkspace
      const app = w.connect()
      app.viewer({ cameraTouched: false })
      const seen: string[] = []
      app.subscribe((e) => seen.push(e.type))
      const agent = w.connect()
      yield* Effect.promise(() => tabsOf(agent.execute({ cmd: "tab.open" }, claude)))
      expect(app.session()).toBe(w.sessions()[1])
      yield* Effect.promise(() => ok(agent.execute({ cmd: "study.set", name: "Hook" }, claude)))
      expect(seen).toContain("command.applied")
    }),
  )

  it.effect("pause agents on every tab, new ones included", () =>
    Effect.gen(function* () {
      const w = yield* newWorkspace
      yield* Effect.promise(() => tabsOf(send(w, { cmd: "tab.open" })))
      yield* Effect.promise(() => ok(send(w, { cmd: "agents.pause", paused: true })))
      yield* Effect.promise(() => tabsOf(send(w, { cmd: "tab.open" })))
      expect(w.sessions().map((s: Session) => s.snapshot().agents.paused)).toEqual([
        true,
        true,
        true,
      ])
      const refused = yield* Effect.promise(() =>
        send(w, { cmd: "tab.switch", tab: "tab-1" }, claude),
      )
      expect(refused.ok === false && refused.error.code).toBe("AgentsPaused")
    }),
  )

  it.effect("tell subscribers when the tabs change", () =>
    Effect.gen(function* () {
      const w = yield* newWorkspace
      const views: TabsView[] = []
      w.onTabs((v) => views.push(v))
      yield* Effect.promise(() => tabsOf(send(w, { cmd: "tab.open" })))
      yield* Effect.promise(() => ok(send(w, { cmd: "mesh.set", size: "fine" })))
      expect(views.map((v) => [ids(v).length, v.shown.unsaved])).toEqual([
        [2, false],
        [2, true],
      ])
    }),
  )

  // Saving changes no history and sends no event, yet the tab is saved now. The strip said
  // "l-bracket, unsaved" for a study autosave had already written, until something else changed.
  it.effect("tell subscribers when a tab's study is saved", () =>
    Effect.gen(function* () {
      const w = yield* newWorkspace
      const views: TabsView[] = []
      w.onTabs((v) => views.push(v))
      yield* Effect.promise(() => ok(send(w, { cmd: "study.set", name: "Bracket" })))
      expect(views.at(-1)?.shown.unsaved).toBe(true)
      yield* Effect.promise(() => ok(send(w, { cmd: "study.save", path: "bracket.loadpath.json" })))
      yield* Effect.promise(() => Promise.resolve())
      expect(views.at(-1)?.shown).toMatchObject({ title: "bracket", unsaved: false })
    }),
  )
})

describe("a session outside a workspace", () => {
  it.effect("refuses tab commands, saying where tabs are", () =>
    Effect.gen(function* () {
      const session = yield* makeSession({
        workDir: "/study",
        scratchDir: "/scratch",
        sweepLimit: 25,
        allowedRoots: [],
        samplesDir: "/no-samples",
        recovery: null,
        privacy: () => NOTHING_PRIVATE,
      }).pipe(Effect.provide(memoryDisk().layer))
      const reply = yield* Effect.promise(() => session.execute({ cmd: "tab.list" }, maya))
      expect(reply.ok === false && reply.error.code).toBe("NoTabs")
    }),
  )
})

describe("the app's update (app.update)", () => {
  const withApp = Effect.gen(function* () {
    const disk = memoryDisk()
    const first = yield* makeSession({
      workDir: "/study",
      scratchDir: "/scratch",
      sweepLimit: 25,
      allowedRoots: [],
      samplesDir: "/no-samples",
      recovery: null,
      privacy: () => NOTHING_PRIVATE,
    }).pipe(Effect.provide(disk.layer))
    const askedBy: string[] = []
    const view: UpdateView = {
      running: "0.1.0",
      update: { state: "ready", version: "0.2.0", asked: null },
    }
    const app: AppHost = {
      update: () => view,
      restartToUpdate: async (author) => {
        askedBy.push(author.name)
        return Result.succeed(view)
      },
    }
    return { w: makeWorkspace({ first, tabs: null, app }), askedBy, view }
  })

  it.effect(
    "answers from the app that holds the workspace, and passes on who asks to restart",
    () =>
      Effect.gen(function* () {
        const { w, askedBy, view } = yield* withApp
        expect(yield* Effect.promise(() => ok(send(w, { cmd: "app.update" }, claude)))).toEqual(
          view,
        )
        yield* Effect.promise(() => ok(send(w, { cmd: "app.update", restart: true }, claude)))
        expect(askedBy).toEqual(["Claude"])
        expect(w.update()).toEqual(view)
      }),
  )

  it.effect("refuses a paused agent, as every other command", () =>
    Effect.gen(function* () {
      const { w, askedBy } = yield* withApp
      yield* Effect.promise(() => ok(send(w, { cmd: "agents.pause", paused: true })))
      const reply = yield* Effect.promise(() =>
        send(w, { cmd: "app.update", restart: true }, claude),
      )
      expect(reply.ok === false && reply.error.code).toBe("AgentsPaused")
      expect(askedBy).toEqual([])
    }),
  )

  it.effect("is NoUpdate anywhere but the desktop app", () =>
    Effect.gen(function* () {
      const w = yield* newWorkspace
      const reply = yield* Effect.promise(() => send(w, { cmd: "app.update" }, claude))
      expect(reply.ok === false && reply.error.code).toBe("NoUpdate")
      expect(w.update()).toBeNull()
    }),
  )
})

/** What a tab's title is made from: the study file, the study's name and the part. */
const titled = (file: string | null, path: string | null): Parameters<typeof tabTitle>[0] => ({
  file,
  name: null,
  geometry: path === null ? { status: "none" } : { status: "detached", path },
})

// A tab named "l-bracket.step" became "l-bracket" at its first edit, when autosave gave it a study
// file: the part's name and the study file's name now read the same.
describe("a tab's title", () => {
  it("is the part's name without its extension, before and after the study has a file", () => {
    expect(tabTitle(titled(null, "/parts/l-bracket.step"))).toBe("l-bracket")
    expect(tabTitle(titled("/projects/l-bracket.loadpath.json", "/parts/l-bracket.step"))).toBe(
      "l-bracket",
    )
    expect(tabTitle(titled(null, "C:\\parts\\Hook.STP"))).toBe("Hook")
    expect(tabTitle(titled(null, null))).toBe("Untitled study")
  })
})
