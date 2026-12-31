import {
  type Author,
  AuthorSchema,
  type Command,
  type CommandResult,
  type LoadpathError,
  type OwnTab,
  type ProjectCommand,
  type StudySnapshot,
  type TabCommand,
  type TabId,
  type TabView,
  type TabsView,
  type UpdateView,
  type UserSelection,
  type ViewerReport,
  accessOf,
  commandText,
  decodeCommand,
  decodeOrError,
  errorFromReply,
  errorReply,
  hasUnsavedChanges,
  holdsNothing,
  isCommandName,
  isHumanOnly,
  isPerson,
  isProjectCommand,
  isRecord,
  isTabCommand,
  loadpathError,
} from "@loadpath/contracts"
import { Result } from "effect"
import { agentsPaused } from "./agents.ts"
import { type AppHost, noUpdates } from "./app-host.ts"
import type { Blob } from "./blobs.ts"
import type { Parked } from "./park.ts"
import { personOnly } from "./person-only.ts"
import { type ProjectTabs, projectCommand } from "./projects/commands.ts"
import type { Library } from "./projects/library.ts"
import { type Thumbnails, createThumbnails } from "./projects/thumbnails.ts"
import type { Listener, Session, SessionClient } from "./session.ts"
import type { RecoveryClock } from "./state.ts"
import * as Tabs from "./tab-list.ts"

/*
 * Study tabs: a workspace holds one session per tab and answers the tab.* commands. Every other
 * command goes to a connection's tab: an app's connection (one that reported a viewport) follows
 * the shown tab; any other connection follows it too until it opens or switches tabs itself, and
 * then stays on that tab, so a person clicking another tab never redirects an agent mid-task.
 * A connection may also ask for a tab of its own (ownTab), opened behind the shown one: `loadpath
 * run` works in one per script, so its work shows in the app and never in the tab a person uses.
 * Tabs share the machine because their sessions run in one process: one solver core pool and one
 * mesh memory pool (packages/solver-calculix cores.ts, packages/mesher-gmsh memory.ts).
 */

/** The study folder and limits of a script's tab, as `loadpath run` without the app has them. */
export interface ScriptSpace {
  /** The script's folder: its relative paths resolve here, and it may write here. */
  readonly folder: string
  /** Other folders its command line named to write in. */
  readonly writes: readonly string[]
  readonly sweepLimit: number
  /**
   * Whether the study is not to be saved by itself now: the script holds it, or another tab has
   * the same file open. A study a person changed is saved like any project.
   */
  readonly unkept: () => boolean
}

export interface WorkspaceOptions {
  /** The first tab's session. */
  readonly first: Session
  /**
   * How new tabs are made, and where a closed tab keeps its study until it is reopened. Null for
   * a host that serves one study: the tab commands then fail with NoTabs.
   */
  readonly tabs: {
    readonly open: (script?: ScriptSpace) => Promise<Session>
    readonly closedDir: string
  } | null
  /** The desktop app, which answers app.update; absent for every other host. */
  readonly app?: AppHost
  /**
   * The projects library (projects/library.ts), which answers the project.* commands; absent for
   * a host without one, where they fail with NoTabs. Needs `tabs`. The clock times the pictures,
   * drawn a moment after a change and with a pause between them.
   */
  readonly projects?: { readonly library: Library; readonly clock: RecoveryClock }
}

/** One live connection (a WebSocket): its commands go to its tab. */
export interface WorkspaceClient extends SessionClient {
  /** The session of the tab this connection's commands go to now. */
  readonly session: () => Session
  /** Events of this connection's tab, following it from tab to tab. */
  readonly subscribe: (listener: Listener) => () => void
  /** Open a tab for this connection behind the shown one, and send its commands there from now on. */
  readonly ownTab: (ask: OwnTab) => Promise<Result.Result<TabView, LoadpathError>>
}

export interface Workspace {
  readonly tabs: () => TabsView
  /** The shown tab's session. */
  readonly shown: () => Session
  /** Every tab's session, left to right. */
  readonly sessions: () => readonly Session[]
  /**
   * The tabs whose study is someone's to keep, left to right: all but the script tabs nobody has
   * changed, which running the script makes again. Quitting asks about these only.
   */
  readonly kept: () => readonly { readonly id: TabId; readonly session: Session }[]
  /**
   * One command from outside any connection (the desktop's menus): tab commands here,
   * agents.pause on every tab, the rest on the shown tab.
   */
  readonly execute: (command: unknown, author: unknown) => Promise<CommandResult>
  /** Events of every tab. */
  readonly subscribe: (listener: Listener) => () => void
  /** Called with the tabs whenever they change. */
  readonly onTabs: (listener: (tabs: TabsView) => void) => () => void
  /** A blob of any tab (blob ids are unique across sessions). */
  readonly blob: (id: string) => Blob | undefined
  readonly connect: () => WorkspaceClient
  /** The app's update, when an app holds this workspace (GET /health reports it). */
  readonly update: () => UpdateView | null
  /** A picture from the projects list by file name ("<key>-dark.png"); null when there is none. */
  readonly picture: (file: string) => Promise<Uint8Array | null>
  /** The projects list's background pictures (tests wait for them); null without a library. */
  readonly thumbnails: Thumbnails | null
  /**
   * The workspace ends: its background work (the projects list's pictures) stops and is awaited,
   * so it opens no session after this resolves. Each tab's session ends on its own (Session.end).
   */
  readonly end: () => Promise<void>
}

interface Tab {
  readonly id: TabId
  readonly session: Session
  /** Its last run or sweep failed, and nothing has happened since. */
  failed: boolean
  /** The script whose study it holds; null for a person's or an agent's tab. */
  script: ScriptHold | null
  /** What a script's tab was made with, also once it is someone's. */
  readonly space: ScriptSpace | null
  readonly stop: () => void
}

/**
 * A script's hold on its tab. It ends when anyone else changes the study: the tab is then theirs,
 * and no script takes it again.
 */
interface ScriptHold {
  readonly file: string
  /** The connection running the script; null once it has gone. */
  owner: Attachment | null
}

/** Script tabs that stay open once their scripts have ended: enough to compare a few variants. */
const MAX_SCRIPT_TABS = 3

interface ClosedTab {
  readonly index: number
  readonly parked: Parked
}

/** What one connection is attached to. */
interface Attachment {
  /** It reported a viewport: it always follows the shown tab. */
  viewer: ViewerReport | null
  /** The tab it opened or switched to last; null to follow the shown tab. */
  pinned: TabId | null
  /**
   * What it may do in a tab of its own. Null for a connection that never asked for one: when its
   * tab goes, it follows the shown tab. Any other is refused then, so work meant for a tab a
   * person closed never lands in the one they have in front.
   */
  own: "script" | "agent" | null
  /** Its connection to the session of its tab now. */
  current: { readonly tab: TabId; readonly client: SessionClient }
  readonly listeners: Set<Listener>
  /** Re-attach when its tab is no longer the one it should be on. */
  readonly sync: () => void
}

const refused = (error: LoadpathError): CommandResult => ({ ok: false, error: errorReply(error) })

const baseName = (path: string): string => path.split(/[\\/]/).at(-1) ?? path

/**
 * "bracket.loadpath.json" → "bracket", else the study's name, else the part's name ("l-bracket.step"
 * → "l-bracket"): a study file autosave makes is named after the part, so the tab keeps its name
 * at the first edit.
 */
export const tabTitle = (snapshot: Pick<StudySnapshot, "file" | "name" | "geometry">): string => {
  if (snapshot.file !== null) return baseName(snapshot.file).replace(/\.loadpath\.json$/i, "")
  if (snapshot.name !== null) return snapshot.name
  if (snapshot.geometry.status !== "none")
    return baseName(snapshot.geometry.path).replace(/\.[a-z0-9]+$/i, "")
  return "Untitled study"
}

const notOpen = (id: TabId, open: readonly TabId[]): LoadpathError =>
  loadpathError(
    "TabNotFound",
    `There is no open tab ${id}. Open tabs: ${open.join(", ")}.`,
    `Use one of those, or list them with ${commandText({ cmd: "tab.list" })}.`,
  )

const ownTabClosed = (own: "script" | "agent"): LoadpathError =>
  loadpathError(
    "TabNotFound",
    "The tab this was working in was closed in the app, so the command was not run.",
    own === "script"
      ? "Ask the user before running it again: a new run opens a new tab."
      : `Ask the user before going on. To work in a new tab, send ${commandText({ cmd: "tab.open" })}.`,
  )

const scriptHasOneTab = (cmd: string): LoadpathError =>
  loadpathError(
    "NoTabs",
    `A script works in its own tab and leaves the user's others alone. It cannot send ${cmd}.`,
    "Take the step out of the script. To work with the app's tabs, connect the agent with `loadpath mcp`.",
  )

const unsavedTab = (tab: TabView): LoadpathError =>
  loadpathError(
    "TabUnsaved",
    `${tab.title} (${tab.id}) has unsaved changes.`,
    `Ask the user. To keep them, show the tab and save it with ${commandText({ cmd: "study.save", path: `${tab.title}.loadpath.json` })}; to drop them, send ${commandText({ cmd: "tab.close", tab: tab.id, discard: true })}.`,
  )

const runningTab = (tab: TabView): LoadpathError =>
  loadpathError(
    "Busy",
    `${tab.title} (${tab.id}) is running.`,
    `Wait for it to finish (the job.ended event), or ask the user, then send ${commandText({ cmd: "tab.close", tab: tab.id, discard: true })} to cancel the run and close it.`,
  )

const nothingToReopen = (): LoadpathError =>
  loadpathError(
    "NothingToReopen",
    "No tab has been closed, so there is none to reopen.",
    `Open one with ${commandText({ cmd: "tab.open" })}.`,
  )

const workspaceEnded = (): LoadpathError =>
  loadpathError(
    "NoTabs",
    "Loadpath is closing, so it opens no more tabs.",
    "Start Loadpath again to open a study.",
  )

const STEP = /\.(step|stp)$/i

/** "/work/s-after-coarse.json" → "s-after-coarse". */
const scriptTitle = (file: string): string =>
  baseName(file).replace(/\.loadpath\.json$|\.json$/i, "")

const folderOf = (file: string): string => file.slice(0, -baseName(file).length - 1) || "/"

/** Whether a command, sent by someone else, makes a script's study theirs. */
const changesStudy = (cmd: unknown): boolean => {
  if (typeof cmd !== "string" || !isCommandName(cmd) || cmd === "study.cancel") return false
  const access = accessOf(cmd)
  return access !== "look" && access !== "control"
}

/** Who opens a study out of sight to draw its picture. */
const LIBRARY: Author = { kind: "human", name: "Loadpath" }

/** How long after a study's last change its picture is drawn again. */
const PICTURE_DELAY_MS = 1500

/** A project path as given: absolute as is, relative in the projects folder. */
const resolvePath = (folder: string, path: string): string =>
  path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path) ? path : `${folder}/${path}`

/** A command decoded with its own field errors, then checked to be one of `family`'s. */
const decodeFamily =
  <C extends Command>(family: string, is: (command: Command) => command is C) =>
  (input: unknown): Result.Result<C, LoadpathError> =>
    Result.flatMap(decodeCommand(input), (c) =>
      is(c)
        ? Result.succeed(c)
        : Result.fail(
            loadpathError(
              "InvalidCommand",
              `Only ${family} commands can be sent here. ${c.cmd} is not one.`,
              `Send one of the ${family}.* commands.`,
            ),
          ),
    )

const decodeTab = decodeFamily<TabCommand>("tab", isTabCommand)
const decodeProject = decodeFamily<ProjectCommand>("project", isProjectCommand)

export const makeWorkspace = (options: WorkspaceOptions): Workspace => {
  const nextId = Tabs.tabIds()
  const tabs = new Map<TabId, Tab>()
  const listeners = new Set<Listener>()
  const tabListeners = new Set<(tabs: TabsView) => void>()
  const attachments = new Set<Attachment>()
  let closed: readonly ClosedTab[] = []
  let paused: { readonly by: Author } | null = null
  /** The person's standards.use, repeated on every new tab; null: none sent. */
  let standardsChoice: { readonly command: unknown; readonly by: unknown } | null = null
  let lastSent = ""

  let changing = false
  /** A change no event announced (a save): tell tab subscribers once it is made. */
  const changedSoon = () => {
    if (changing) return
    changing = true
    queueMicrotask(() => {
      changing = false
      changed()
    })
  }

  const add = (
    session: Session,
    script: { readonly hold: ScriptHold; readonly space: ScriptSpace } | null = null,
  ): Tab => {
    const id = nextId()
    const unsubscribe = session.subscribe((event) => {
      if (event.type === "job.ended" && (event.kind === "run" || event.kind === "sweep"))
        tab.failed = event.outcome === "failed"
      else if (event.type === "study.changed" || event.type === "command.applied")
        tab.failed = false
      for (const listener of listeners) listener(event)
      changed()
    })
    const unwatch = session.watch(changedSoon)
    const tab: Tab = {
      id,
      session,
      failed: false,
      script: script?.hold ?? null,
      space: script?.space ?? null,
      stop: () => {
        unsubscribe()
        unwatch()
      },
    }
    tabs.set(id, tab)
    return tab
  }

  let list = Tabs.singleTab(add(options.first).id)

  /**
   * The only way a tab leaves the map: unhooked from the workspace, no connection pinned to it, and
   * its session ended (no watcher, standards check, autosave or recovery copy of it runs on). The
   * map changes now; the caller updates the list in the same step, then awaits the end.
   */
  const retire = (tab: Tab): Promise<void> => {
    tab.stop()
    tabs.delete(tab.id)
    for (const a of attachments) if (a.pinned === tab.id) a.pinned = null
    return tab.session.end()
  }

  /**
   * Tab and project commands run one at a time, in the order they came, as reconnectAgents does:
   * each checks the tabs, awaits, then changes them, so two at once would act on a list that is no
   * longer there (a tab closed twice is parked twice and reopens twice).
   */
  let turn: Promise<unknown> = Promise.resolve()
  const oneAtATime = <A>(work: () => Promise<A>): Promise<A> => {
    const next = turn.then(work)
    turn = next.catch(() => undefined)
    return next
  }

  const tabOf = (id: TabId): Tab => {
    const tab = tabs.get(id)
    // The list and the map change together; an id in one is in the other.
    if (tab === undefined) throw new Error(`Tab ${id} is in the list but has no session`)
    return tab
  }

  const viewOf = (id: TabId): TabView => {
    const { session, failed, script } = tabOf(id)
    const snapshot = session.snapshot()
    return {
      id,
      title: script === null ? tabTitle(snapshot) : scriptTitle(script.file),
      file: snapshot.file,
      // The script holds what its tab shows: closing it loses nothing.
      unsaved: script === null && hasUnsavedChanges(snapshot),
      state: snapshot.run.state === "busy" ? "running" : failed ? "failed" : "idle",
      holds: script !== null ? "script" : holdsNothing(snapshot) ? "nothing" : "study",
    }
  }

  const view = (): TabsView => ({
    before: list.before.map(viewOf),
    shown: viewOf(list.shown),
    after: list.after.map(viewOf),
    canReopen: closed.length > 0,
  })

  /** Tell tab subscribers, once per change they can see, and move connections that follow. */
  function changed() {
    for (const a of attachments) a.sync()
    if (tabListeners.size === 0) return
    const next = view()
    const text = JSON.stringify(next)
    if (text === lastSent) return
    lastSent = text
    for (const listener of tabListeners) listener(next)
  }

  const setList = (next: Tabs.TabList) => {
    list = next
    changed()
  }

  /** Set when the workspace ends: no session is opened after it, as a tab or out of sight. */
  let ended = false

  /** A new tab's session, paused like the others when agents are paused. */
  const newSession = async (
    host: NonNullable<WorkspaceOptions["tabs"]>,
    script?: ScriptSpace,
  ): Promise<Result.Result<Session, LoadpathError>> => {
    if (ended) return Result.fail(workspaceEnded())
    const session = await host.open(script)
    if (paused !== null) await session.execute({ cmd: "agents.pause", paused: true }, paused.by)
    if (standardsChoice !== null) await session.execute(standardsChoice.command, standardsChoice.by)
    return Result.succeed(session)
  }

  /** A new tab right of the shown one, shown, its study opened by `first`; gone again if that fails. */
  const openWith = async (
    host: NonNullable<WorkspaceOptions["tabs"]>,
    first: unknown,
    author: Author,
  ): Promise<Result.Result<Tab, LoadpathError>> => {
    const session = await newSession(host)
    if (Result.isFailure(session)) return Result.fail(session.failure)
    const tab = add(session.success)
    if (first !== null) {
      const reply = await tab.session.execute(first, author)
      if (!reply.ok) {
        // As if nothing had happened: the tab goes, and the one shown before stays.
        await retire(tab)
        return Result.fail(errorFromReply(reply.error))
      }
    }
    const before = list.shown
    setList(Tabs.open(list, tab.id))
    // Opened with a study (not a blank tab of its own, which ⌘T asks for).
    if (first !== null) await dropIfBlank(before)
    return Result.succeed(tab)
  }

  /**
   * The tab a study was opened from goes when it holds nothing (never saved, no part, nothing to
   * lose, idle): the lobby's blank tab becomes the project instead of staying behind it.
   */
  const dropIfBlank = async (id: TabId): Promise<void> => {
    const tab = tabs.get(id)
    if (tab === undefined) return
    if (!holdsNothing(tab.session.snapshot())) return
    const result = Tabs.close(list, id)
    if (result.kind !== "closed") return
    const retiring = retire(tab)
    setList(result.list)
    await retiring
  }

  // ---- Script tabs: opened behind the shown tab for `loadpath run` and the CLI's other commands.

  /** A script's tab nobody uses now: its script has ended, and nobody has changed it. */
  const isFree = (tab: Tab): tab is Tab & { readonly script: ScriptHold } =>
    tab.script !== null && tab.script.owner === null && tab.session.snapshot().run.state === "idle"

  /** Close the oldest free script tabs over the limit, never the one in front. */
  const trimScriptTabs = async (): Promise<void> => {
    // The map keeps the order tabs were made in.
    const held = [...tabs.values()].filter((tab) => tab.script !== null)
    const free = held.filter((tab) => isFree(tab) && tab.id !== list.shown)
    const closing = free.slice(0, Math.max(0, held.length - MAX_SCRIPT_TABS))
    const retiring = closing.map((tab) => {
      const result = Tabs.close(list, tab.id)
      const gone = retire(tab)
      if (result.kind === "closed") list = result.list
      return gone
    })
    if (retiring.length > 0) changed()
    await Promise.all(retiring)
  }

  /** Someone other than its script changes a script tab's study: it is theirs from now on. */
  const claim = (id: TabId, by: Attachment | null, cmd: unknown) => {
    const tab = tabs.get(id)
    if (tab === undefined || tab.script === null) return
    if (by !== null && tab.script.owner === by) return
    if (changesStudy(cmd)) tab.script = null
  }

  const openScriptTab = async (
    host: NonNullable<WorkspaceOptions["tabs"]>,
    script: NonNullable<OwnTab["script"]>,
    owner: Attachment,
  ): Promise<Result.Result<Tab, LoadpathError>> => {
    const space: ScriptSpace = {
      folder: folderOf(script.file),
      writes: script.writes,
      sweepLimit: script.sweepLimit,
      unkept: () => {
        const tab = [...tabs.values()].find((t) => t.space === space)
        if (tab === undefined || tab.script !== null) return true
        const file = tab.session.snapshot().file
        return (
          file !== null &&
          [...tabs.values()].some((t) => t !== tab && t.session.snapshot().file === file)
        )
      },
    }
    const session = await newSession(host, space)
    if (Result.isFailure(session)) return Result.fail(session.failure)
    // A command stopped while its tab was being made has no owner left to free it.
    const hold = { file: script.file, owner: attachments.has(owner) ? owner : null }
    const tab = add(session.success, { hold, space })
    // Its last tab, or for a study file, the tab of the script that saved it.
    const last = [...tabs.values()].find(
      (t) =>
        isFree(t) &&
        t !== tab &&
        (t.script.file === script.file || t.session.snapshot().file === script.file),
    )
    if (last === undefined) setList(Tabs.openBehind(list, tab.id))
    else {
      const replaced = Tabs.replace(list, last.id, tab.id)
      const gone = retire(last)
      setList(replaced)
      await gone
    }
    return Result.succeed(tab)
  }

  const ownTab = async (
    ask: OwnTab,
    asker: Attachment,
  ): Promise<Result.Result<TabView, LoadpathError>> => {
    if (paused !== null) return Result.fail(agentsPaused())
    const host = options.tabs
    if (host === null) return Result.fail(Tabs.noTabs("A tab of its own"))
    let tab: Tab
    if (ask.script === null) {
      const session = await newSession(host)
      if (Result.isFailure(session)) return Result.fail(session.failure)
      tab = add(session.success)
      setList(Tabs.openBehind(list, tab.id))
    } else {
      const opened = await openScriptTab(host, ask.script, asker)
      if (Result.isFailure(opened)) return Result.fail(opened.failure)
      tab = opened.success
    }
    if (!attachments.has(asker)) {
      await trimScriptTabs()
      return Result.fail(ownTabClosed(ask.script === null ? "agent" : "script"))
    }
    asker.pinned = tab.id
    asker.own = ask.script === null ? "agent" : "script"
    if (ask.show && holdsNothing(tabOf(list.shown).session.snapshot()))
      setList(Tabs.show(list, tab.id))
    asker.sync()
    await trimScriptTabs()
    return Result.succeed(viewOf(tab.id))
  }

  /** Answer one tab command; `pin` is the connection that sent it, which then stays on its tab. */
  const tabCommand = async (
    command: TabCommand,
    author: Author,
    pin: (id: TabId | null) => void,
  ): Promise<Result.Result<TabsView, LoadpathError>> => {
    const host = options.tabs
    const ids = Tabs.order(list)
    const known = (id: TabId) => (Tabs.has(list, id) ? null : notOpen(id, ids))
    switch (command.cmd) {
      case "tab.list":
        return Result.succeed(view())
      case "tab.switch": {
        const missing = known(command.tab)
        if (missing !== null) return Result.fail(missing)
        pin(command.tab)
        setList(Tabs.show(list, command.tab))
        return Result.succeed(view())
      }
      case "tab.move": {
        const missing = known(command.tab)
        if (missing !== null) return Result.fail(missing)
        setList(Tabs.move(list, command.tab, command.to))
        return Result.succeed(view())
      }
      case "tab.open": {
        if (host === null) return Result.fail(Tabs.noTabs(command.cmd))
        const path = command.path
        // A study already open in a tab is shown: a second copy could lose the first's edits.
        const open =
          path === undefined
            ? undefined
            : ids.find((id) => {
                const file = tabOf(id).session.snapshot().file
                return file !== null && (file === path || file.endsWith(`/${path}`))
              })
        if (open !== undefined) {
          // A script's tab opened by name is the opener's: they mean to work in it.
          tabOf(open).script = null
          pin(open)
          setList(Tabs.show(list, open))
          return Result.succeed(view())
        }
        const opening =
          path === undefined
            ? null
            : STEP.test(path)
              ? { cmd: "geometry.import", path }
              : { cmd: "study.open", path }
        const opened = await openWith(host, opening, author)
        if (Result.isFailure(opened)) return Result.fail(opened.failure)
        pin(opened.success.id)
        return Result.succeed(view())
      }
      case "tab.close": {
        const missing = known(command.tab)
        if (missing !== null) return Result.fail(missing)
        const tab = tabOf(command.tab)
        const closing = viewOf(command.tab)
        const discard = command.discard === true
        if (closing.unsaved && !discard) return Result.fail(unsavedTab(closing))
        if (closing.state === "running") {
          if (!discard) return Result.fail(runningTab(closing))
          await tab.session.execute({ cmd: "study.cancel" }, author)
        }
        const result = Tabs.close(list, command.tab)
        if (result.kind === "last" && host === null) return Result.fail(Tabs.noTabs(command.cmd))
        // The last tab gives way to a blank one, made first: the list is never empty.
        let fresh: Session | null = null
        if (result.kind === "last" && host !== null) {
          const opened = await newSession(host)
          if (Result.isFailure(opened)) return Result.fail(opened.failure)
          fresh = opened.success
        }
        if (host !== null) {
          const parked = await tab.session.park(`${host.closedDir}/${tab.id}.loadpath.json`)
          if (Result.isSuccess(parked))
            closed = [...closed, { index: result.index, parked: parked.success }].slice(
              -Tabs.MAX_CLOSED_TABS,
            )
        }
        await tab.session.recovery.discard("own")
        const retiring = retire(tab)
        if (fresh !== null) setList(Tabs.singleTab(add(fresh).id))
        else if (result.kind === "closed") setList(result.list)
        await retiring
        return Result.succeed(view())
      }
      case "tab.reopen": {
        if (host === null) return Result.fail(Tabs.noTabs(command.cmd))
        const last = closed.at(-1)
        if (last === undefined) return Result.fail(nothingToReopen())
        const opened = await newSession(host)
        if (Result.isFailure(opened)) return Result.fail(opened.failure)
        closed = closed.slice(0, -1)
        const tab = add(opened.success)
        const { parked } = last
        // A tab never saved and never changed has nothing to bring back but itself.
        if (parked.file !== null || parked.unsaved) {
          const reply = await tab.session.unpark(parked, author)
          if (!reply.ok) {
            await retire(tab)
            return Result.fail(errorFromReply(reply.error))
          }
        }
        pin(tab.id)
        setList(Tabs.open(list, tab.id, last.index))
        return Result.succeed(view())
      }
    }
  }

  /** The author of a command answered here, unless they are paused: only people never are. */
  const admitted = (input: unknown): Result.Result<Author, LoadpathError> =>
    Result.flatMap(
      decodeOrError(AuthorSchema, input, {
        what: "author",
        code: "InvalidAuthor",
        example: { kind: "human", name: "Maya" },
      }),
      (author) =>
        paused !== null && !isPerson(author) ? Result.fail(agentsPaused()) : Result.succeed(author),
    )

  /** The app's update, from the app that lends it (AppHost); every other host has none. */
  const appUpdate = async (input: unknown, authorInput: unknown): Promise<CommandResult> => {
    const author = admitted(authorInput)
    if (Result.isFailure(author)) return refused(author.failure)
    const command = decodeCommand(input)
    if (Result.isFailure(command)) return refused(command.failure)
    const app = options.app
    if (app === undefined) return refused(noUpdates())
    const answer =
      command.success.cmd === "app.update" && command.success.restart === true
        ? await app.restartToUpdate(author.success)
        : Result.succeed(app.update())
    return Result.isSuccess(answer)
      ? { ok: true, value: answer.success, events: [] }
      : refused(answer.failure)
  }

  /** Run one command for a connection (or none): tab commands, pausing, or the tab's session. */
  const run = async (
    input: unknown,
    authorInput: unknown,
    target: () => SessionClient | Session,
    pin: (id: TabId | null) => void,
  ): Promise<CommandResult> => {
    const cmd = isRecord(input) ? input["cmd"] : undefined
    if (cmd === "app.update") return appUpdate(input, authorInput)
    if (typeof cmd === "string" && cmd.startsWith("tab.")) {
      const author = admitted(authorInput)
      if (Result.isFailure(author)) return refused(author.failure)
      const command = decodeTab(input)
      if (Result.isFailure(command)) return refused(command.failure)
      const tab = command.success
      const answer = await (tab.cmd === "tab.list"
        ? tabCommand(tab, author.success, pin)
        : oneAtATime(() => tabCommand(tab, author.success, pin)))
      return Result.isSuccess(answer)
        ? { ok: true, value: answer.success, events: [] }
        : refused(answer.failure)
    }
    if (typeof cmd === "string" && cmd.startsWith("project.")) {
      const author = admitted(authorInput)
      if (Result.isFailure(author)) return refused(author.failure)
      const command = decodeProject(input)
      if (Result.isFailure(command)) return refused(command.failure)
      const project = command.success
      const no = personOnly(project.cmd, author.success)
      if (no !== null) return refused(no)
      const host = projectTabs(pin)
      if (host === null) return refused(Tabs.noTabs(String(cmd)))
      const answer = await (project.cmd === "project.list"
        ? projectCommand(host, project, author.success)
        : oneAtATime(() => projectCommand(host, project, author.success)))
      return Result.isSuccess(answer)
        ? { ok: true, value: answer.success, events: [] }
        : refused(answer.failure)
    }
    if (cmd === "agents.pause") {
      // Pausing is the person's word on every agent, so it holds on every tab.
      const reply = await target().execute(input, authorInput)
      if (!reply.ok) return reply
      const decoded = decodeCommand(input)
      const author = decodeOrError(AuthorSchema, authorInput, {
        what: "author",
        code: "InvalidAuthor",
      })
      if (Result.isSuccess(decoded) && decoded.success.cmd === "agents.pause") {
        paused = decoded.success.paused && Result.isSuccess(author) ? { by: author.success } : null
        for (const session of sessions())
          if (session.snapshot().agents.paused !== decoded.success.paused)
            await session.execute(input, authorInput)
      }
      return reply
    }
    if (cmd === "standards.use") {
      // The company standards are the person's choice for every study, so every tab follows it.
      const asked = target()
      const reply = await asked.execute(input, authorInput)
      if (!reply.ok) return reply
      standardsChoice = { command: input, by: authorInput }
      for (const session of sessions())
        if (session !== asked) await session.execute(input, authorInput)
      return reply
    }
    return target().execute(input, authorInput)
  }

  const sessions = () => Tabs.order(list).map((id) => tabOf(id).session)
  const kept = () =>
    Tabs.order(list)
      .map(tabOf)
      .filter((tab) => tab.script === null)
      .map(({ id, session }) => ({ id, session }))

  // ---- The projects library: project.* commands, pictures, and studies opened from elsewhere.

  const library = options.projects?.library ?? null
  const clock = options.projects?.clock ?? null
  const tabWithFile = (study: string): Tab | null => {
    for (const id of Tabs.order(list)) {
      const tab = tabOf(id)
      if (tab.session.snapshot().file === study) return tab
    }
    return null
  }

  const thumbnails =
    library === null || clock === null || options.tabs === null
      ? null
      : createThumbnails(library, clock, {
          open: (study) => {
            const tab = tabWithFile(study)
            return tab === null ? null : () => tab.session.picture()
          },
          unopened: async (study) => {
            const host = options.tabs
            if (host === null) return null
            // Out of sight: never a tab, so nobody sees it open, and opening it changes nothing.
            const opened = await newSession(host)
            if (Result.isFailure(opened)) return null
            const session = opened.success
            try {
              const reply = await session.execute({ cmd: "study.open", path: study }, LIBRARY)
              if (!reply.ok) return null
              const drawn = session.picture()
              return drawn !== null && Result.isSuccess(drawn) ? drawn.success : null
            } finally {
              // Drawn and let go.
              await session.end()
            }
          },
        })

  /** A study changed: remember it if it is from elsewhere, and redraw its picture soon. */
  const pictureTimers = new Map<string, () => void>()
  const noteStudies = () => {
    if (library === null || clock === null || thumbnails === null) return
    for (const { session } of kept()) {
      const file = session.snapshot().file
      if (file === null) continue
      void library.remember(file)
      pictureTimers.get(file)?.()
      pictureTimers.set(
        file,
        clock.after(PICTURE_DELAY_MS, () => {
          pictureTimers.delete(file)
          thumbnails.request(file)
        }),
      )
    }
  }

  const projectTabs = (pin: (id: TabId | null) => void): ProjectTabs | null => {
    const host = options.tabs
    if (library === null || host === null) return null
    return {
      library,
      withFile: tabWithFile,
      open: async (first, author) => {
        const opened = await openWith(host, first, author)
        if (Result.isSuccess(opened)) pin(opened.success.id)
        return opened
      },
      openPath: (path, author) => tabCommand({ cmd: "tab.open", path }, author, pin).then((r) => r),
      closeForGood: async (id, study, author) => {
        await tabCommand({ cmd: "tab.close", tab: id, discard: true }, author, pin)
        // Its files are in the Trash: reopening it would write them back.
        closed = closed.filter((c) => c.parked.file !== study)
        changed()
      },
      resolve: (path) => resolvePath(library.folder(), path),
      allowed: (access, path, author) => tabOf(list.shown).session.agentPath(access, path, author),
      listed: () => {
        void library.wanted().then((studies) => {
          for (const study of studies) thumbnails?.request(study)
        })
      },
    }
  }

  if (library !== null)
    listeners.add((event) => {
      if (event.type === "study.changed" || event.type === "job.ended") noteStudies()
    })

  return {
    tabs: view,
    update: () => options.app?.update() ?? null,
    picture: (file) => library?.picture(file) ?? Promise.resolve(null),
    thumbnails,
    end: async () => {
      ended = true
      for (const cancel of pictureTimers.values()) cancel()
      pictureTimers.clear()
      await thumbnails?.stop()
    },
    shown: () => tabOf(list.shown).session,
    sessions,
    kept,
    execute: (command, author) => {
      claim(list.shown, null, isRecord(command) ? command["cmd"] : undefined)
      return run(
        command,
        author,
        () => tabOf(list.shown).session,
        () => undefined,
      )
    },
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    onTabs: (listener) => {
      tabListeners.add(listener)
      return () => tabListeners.delete(listener)
    },
    blob: (id) => {
      for (const tab of tabs.values()) {
        const found = tab.session.blob(id)
        if (found !== undefined) return found
      }
      return undefined
    },
    connect: () => {
      const wanted = (a: Pick<Attachment, "viewer" | "pinned">): TabId =>
        a.viewer === null && a.pinned !== null && Tabs.has(list, a.pinned) ? a.pinned : list.shown
      const stops = new Map<Listener, () => void>()
      const listen = (a: Attachment) => {
        for (const stop of stops.values()) stop()
        stops.clear()
        const session = tabOf(a.current.tab).session
        for (const listener of a.listeners) stops.set(listener, session.subscribe(listener))
      }
      const first = list.shown
      const attachment: Attachment = {
        viewer: null,
        pinned: null,
        own: null,
        current: { tab: first, client: tabOf(first).session.connect() },
        listeners: new Set(),
        sync: () => {
          const tab = wanted(attachment)
          if (tab === attachment.current.tab) return
          attachment.current.client.close()
          const client = tabOf(tab).session.connect()
          if (attachment.viewer !== null) client.viewer(attachment.viewer)
          attachment.current = { tab, client }
          listen(attachment)
        },
      }
      attachments.add(attachment)
      const pin = (id: TabId | null) => {
        attachment.pinned = id
      }
      /** Why this connection may not send `cmd`: its own tab is gone, or a script's is all it has. */
      const barred = (cmd: unknown): LoadpathError | null => {
        // Refused by who sends it, wherever it is sent (person-only.ts).
        if (typeof cmd === "string" && isCommandName(cmd) && isHumanOnly(cmd)) return null
        if (attachment.own === null) return null
        const forTabs = typeof cmd === "string" && /^(tab|project|app)\./.test(cmd)
        if (forTabs) return attachment.own === "script" ? scriptHasOneTab(cmd) : null
        return attachment.pinned === null ? ownTabClosed(attachment.own) : null
      }
      return {
        execute: (command, author) => {
          attachment.sync()
          const cmd = isRecord(command) ? command["cmd"] : undefined
          const no = barred(cmd)
          if (no !== null) return Promise.resolve(refused(no))
          claim(attachment.current.tab, attachment, cmd)
          return run(command, author, () => attachment.current.client, pin)
        },
        ownTab: (ask) => oneAtATime(() => ownTab(ask, attachment)),
        select: (selection: UserSelection) => {
          attachment.sync()
          return attachment.current.client.select(selection)
        },
        viewer: (report) => {
          attachment.viewer = report
          attachment.sync()
          attachment.current.client.viewer(report)
        },
        session: () => {
          attachment.sync()
          return tabOf(attachment.current.tab).session
        },
        subscribe: (listener) => {
          attachment.listeners.add(listener)
          stops.set(listener, tabOf(attachment.current.tab).session.subscribe(listener))
          return () => {
            attachment.listeners.delete(listener)
            stops.get(listener)?.()
            stops.delete(listener)
          }
        },
        close: () => {
          for (const stop of stops.values()) stop()
          stops.clear()
          attachment.current.client.close()
          attachments.delete(attachment)
          // Its script has ended: the tab stays for the person to read, until others need the room.
          for (const tab of tabs.values())
            if (tab.script?.owner === attachment) tab.script.owner = null
          void oneAtATime(trimScriptTabs)
        },
      }
    },
  }
}

/** A workspace of one tab for a host that serves one study (tab commands fail with NoTabs). */
export const workspaceOf = (session: Session): Workspace =>
  makeWorkspace({ first: session, tabs: null })
