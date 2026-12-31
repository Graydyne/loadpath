import { useEffect, type ReactNode } from "react"
import {
  errorReply,
  loadpathError,
  type Author,
  type CommandJson,
  type StudySnapshot,
  type TabView,
  type TabsView,
  type UpdateView,
  TabIdSchema,
} from "@loadpath/contracts"
import { Schema } from "effect"
import { ActivityPill } from "@/components/activity/ActivityDock"
import { Logo } from "@/components/brand/Logo"
import { EmptyState } from "@/components/empty/EmptyState"
import { CommandPalette } from "@/components/palette/CommandPalette"
import { CommandBar } from "@/components/shell/CommandBar"
import { ConnectAgentDialog } from "@/components/shell/ConnectAgentDialog"
import { OpenPartDialog } from "@/components/shell/OpenPartDialog"
import { RestoreDialog } from "@/components/unsaved/RestoreDialog"
import { ShortcutSheet } from "@/components/shell/ShortcutSheet"
import { SettingsDialog } from "@/components/shell/SettingsDialog"
import { STANDARDS_APPLIED, STANDARDS_BROKEN } from "../standards-fixtures"
import { TitleBar } from "@/components/shell/TitleBar"
import { UpdatePillButton } from "@/components/update/UpdatePill"
import { updatePill } from "@/lib/update-pill"
import type { CheckStatus } from "@/lib/update-check"
import { HintLine } from "@/components/viewport/HintLine"
import { Workspace } from "@/components/shell/Workspace"
import type { ConnectionStatus } from "@/client/session-client"
import { SERVER_CAPABILITIES } from "@/client/ws-client"
import type { AgentClients } from "@loadpath/contracts/desktop"
import type { DesktopBridge } from "@/client/desktop-bridge"
import { useDesktop } from "@/state/desktop-store"
import { useTabClose } from "@/state/tab-close"
import { useTabs } from "@/state/tabs-store"
import { closeQuestion } from "@/lib/study-tabs"
import { useUi, type UiSeed } from "@/state/ui-store"
import { getClient, refresh, useSession } from "@/state/session-store"
import { BRACKET_SETUP, holdReady, mockStudy, Seeded } from "../seed"
import type { GalleryEntry } from "../types"

/*
 * The chrome around the model: title bar, command bar, ⌘K palette, activity pill, empty state,
 * dialogs, and the whole workspace at rest. Each entry renders alone in its own document, so it
 * seeds the global stores directly.
 */

const YOU: Author = { kind: "human", name: "You" }
const CLAUDE: Author = { kind: "agent", name: "Claude Code" }
const CONNECTED: ConnectionStatus = { state: "connected", url: "ws://127.0.0.1:7600/" }
const HOUR = 3_600_000
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()

/** History from an hour ago: old news, so the activity pill has settled. */
const aged = (s: StudySnapshot): StudySnapshot => ({
  ...s,
  history: s.history.map((h) => ({ ...h, at: ago(HOUR) })),
})

const SET_TARGET: CommandJson = { cmd: "study.set", targetSafetyFactor: 2 }

interface Seed {
  readonly status?: ConnectionStatus
  /** Agents on live connections (names). */
  readonly agents?: readonly string[]
  readonly paused?: boolean
  readonly working?: boolean
  /** A change made just now, after the aged setup. */
  readonly latest?: { readonly cmd: CommandJson; readonly by: Author }
  readonly run?: boolean
  readonly platform?: DesktopBridge["platform"]
  /** The desktop app's agent server; listening unless given. */
  readonly agentServer?: DesktopBridge["agentServer"]
  readonly fullScreen?: boolean
  readonly geometry?: boolean
  /** UI state set before the entry renders (an open dialog, the feed). */
  readonly ui?: UiPatch
  /** The server refuses every part import, as it would a path that is not there. */
  readonly refuseImport?: boolean
  /** The session's study tabs; none unless given. */
  readonly tabs?: TabsView
  /** The question closing the shown tab asks (it has unsaved changes). */
  readonly askClose?: boolean
  /** The app's own update, as main would push it. */
  readonly update?: UpdateView
  /** The person's Check for Updates, as Settings' row shows it. */
  readonly updateCheck?: CheckStatus
  /** The company standards in force; none found unless given. */
  readonly standards?: StudySnapshot["standards"]
}

type UiPatch = UiSeed

const noop = () => undefined

/** The agents a Mac might have: two connected, one to set up, one broken, one absent. */
const AGENT_CLIENTS_SEEN: AgentClients = {
  clients: [
    {
      client: "claude",
      label: "Claude Code",
      found: true,
      state: "connected",
      path: "/Users/maya/.claude.json",
      problem: null,
    },
    {
      client: "claude-desktop",
      label: "Claude Desktop",
      found: true,
      state: "none",
      path: "/Users/maya/Library/Application Support/Claude/claude_desktop_config.json",
      problem: null,
    },
    {
      client: "cursor",
      label: "Cursor",
      found: true,
      state: "broken",
      path: "/Users/maya/.cursor/mcp.json",
      problem: null,
    },
    {
      client: "codex",
      label: "Codex",
      found: true,
      state: "connected",
      path: "/Users/maya/.codex/config.toml",
      problem: null,
    },
    {
      client: "gemini",
      label: "Gemini CLI",
      found: false,
      state: "none",
      path: "/Users/maya/.gemini/settings.json",
      problem: null,
    },
  ],
  repaired: [],
}

export const fakeBridge = (
  platform: DesktopBridge["platform"],
  agentServer: DesktopBridge["agentServer"] = { state: "listening", port: 7878, problem: null },
): DesktopBridge => ({
  version: 1,
  platform,
  server: { url: "ws://127.0.0.1:7600/", token: "gallery" },
  agentServer,
  openStepDialog: () => Promise.resolve(null),
  pathForFile: () => "",
  setTheme: noop,
  standards: { choose: () => Promise.resolve(null), open: noop, reveal: noop },
  fullScreen: { get: () => Promise.resolve(false), onChange: () => noop },
  agents: {
    onChange: () => noop,
    reconnect: () => Promise.resolve(agentServer),
    clients: () => Promise.resolve(AGENT_CLIENTS_SEEN),
    connect: () => Promise.resolve(null),
    disconnect: () => Promise.resolve(null),
  },
  updates: {
    get: () => Promise.resolve(null),
    onChange: () => noop,
    restart: () => Promise.resolve(null),
    dismiss: noop,
    download: noop,
    skip: noop,
    check: () => Promise.resolve(null),
    onCheckRequested: () => noop,
    checkHere: noop,
  },
})

async function seed(o: Seed) {
  const client = await mockStudy({
    commands: o.geometry === false ? [] : BRACKET_SETUP,
    run: o.run ?? false,
    patch: aged,
  })
  useSession.setState((s) => ({ activity: s.activity.map((a) => ({ ...a, at: ago(HOUR) })) }))
  if (o.latest) {
    await client.execute(o.latest.cmd, o.latest.by)
    await refresh()
  }
  const snap = useSession.getState().snapshot
  if (snap)
    useSession.setState({
      snapshot: {
        ...snap,
        // Everything is an hour old except the change made just now.
        history: snap.history.map((h, i) =>
          o.latest && i === snap.history.length - 1 ? h : { ...h, at: ago(HOUR) },
        ),
        agents: {
          paused: o.paused ?? false,
          connected: (o.agents ?? []).map((name) => ({ name, since: ago(HOUR) })),
        },
        ...(o.standards === undefined ? {} : { standards: o.standards }),
      },
    })
  useSession.setState({
    status: o.status ?? CONNECTED,
    capabilities: SERVER_CAPABILITIES,
    agentWorking: o.working ?? false,
    agentFocus: null,
  })
  if (o.platform)
    useDesktop.setState({
      bridge: fakeBridge(o.platform, o.agentServer),
      agentServer: o.agentServer ?? { state: "listening", port: 7878, problem: null },
      fullScreen: o.fullScreen ?? false,
    })
  if (o.refuseImport) {
    const execute = client.execute.bind(client)
    client.execute = (cmd, by) =>
      cmd.cmd === "geometry.import"
        ? Promise.resolve({
            ok: false,
            error: errorReply(
              loadpathError(
                "FileNotFound",
                `No file at ${cmd.path}.`,
                "Check the path, or give it relative to the folder loadpath serve runs in.",
              ),
            ),
          })
        : execute(cmd, by)
  }
  useDesktop.setState({
    update: o.update ?? null,
    updateDismissed: null,
    restartRefused: null,
    updateCheck: o.updateCheck ?? { state: "idle" },
  })
  if (o.ui) useUi.setState(o.ui)
  useTabs.setState({ view: o.tabs ?? null })
  const shown = o.tabs?.shown
  const question = shown === undefined ? null : closeQuestion("TabUnsaved", shown)
  useTabClose.setState({
    asking:
      o.askClose === true && shown !== undefined && question !== null
        ? { tab: shown, question }
        : null,
  })
}

function Scene({ seed: s, children }: { seed: Seed; children: ReactNode }) {
  return <Seeded setup={() => seed(s)}>{children}</Seeded>
}

/** macOS draws its traffic lights over the page; the gallery paints stand-ins where they sit. */
export function TrafficLights() {
  return (
    <div aria-hidden className="pointer-events-none absolute top-4 left-3.5 flex gap-2">
      <span className="size-3 rounded-full bg-line-strong" />
      <span className="size-3 rounded-full bg-line-strong" />
      <span className="size-3 rounded-full bg-line-strong" />
    </div>
  )
}

/** Once mounted, the agent makes one more change (a shorter sentence for the activity pill). */
function ThenAgent({ cmd }: { cmd: CommandJson }) {
  useEffect(() => {
    const c = getClient()
    if (c !== null) holdReady(c.execute(cmd, CLAUDE).then(refresh))
  }, [cmd])
  return null
}

function TitleBarFrame({ lights = false }: { lights?: boolean }) {
  return (
    <div className="relative overflow-hidden rounded-lg bg-background text-foreground ring-1 ring-line">
      <TitleBar />
      {lights ? <TrafficLights /> : null}
    </div>
  )
}

/**
 * After mount, acts on the element `selector` finds (opens a menu, types a query) the way a person
 * would. Waits a few frames for portals to mount.
 */
function After({
  selector,
  act,
  children,
}: {
  selector: string
  act: (el: HTMLElement) => void
  children: ReactNode
}) {
  useEffect(() => {
    let frame = 0
    let tries = 0
    const attempt = () => {
      const el = document.querySelector<HTMLElement>(selector)
      if (el) act(el)
      else if (tries++ < 60) frame = requestAnimationFrame(attempt)
    }
    attempt()
    return () => cancelAnimationFrame(frame)
  }, [selector, act])
  return children
}

const click = (el: HTMLElement) => el.click()

const typeQuery = (text: string) => (el: HTMLElement) => {
  if (!(el instanceof HTMLInputElement)) return
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(el, text)
  el.dispatchEvent(new Event("input", { bubbles: true }))
}

/** A stage for floating chrome: the model's canvas colour, positioned children. */
function Stage({ h, children }: { h: number; children: ReactNode }) {
  return (
    <div
      className="viewport-bg relative overflow-hidden rounded-lg text-foreground ring-1 ring-line"
      style={{ height: h }}
    >
      {children}
    </div>
  )
}

/** The update button with its popover open, at the title bar's right end. */
function UpdateRoom({ update, refusal = null }: { update: UpdateView; refusal?: string | null }) {
  const pill = updatePill(update, refusal)
  return pill === null ? null : (
    <div className="flex h-60 justify-end bg-background p-3 text-foreground">
      <UpdatePillButton pill={pill} act={noop} defaultOpen />
    </div>
  )
}

const RUNNING = "0.1.0"
const updateAt = (update: UpdateView["update"]): UpdateView => ({ running: RUNNING, update })
const READY = updateAt({ state: "ready", version: "0.2.0", asked: null })
const AVAILABLE = updateAt({ state: "available", version: "0.2.0" })

/** Fixed-position dialogs centre in the 1280×900 viewport; this keeps them in the screenshot. */
function DialogRoom({ children }: { children: ReactNode }) {
  return <div style={{ height: 820 }}>{children}</div>
}

/*
 * Helpers take `component` and `state` as literals from each call, so test/gallery-coverage.test.ts
 * (which reads the literals) sees every entry.
 */
interface Named<C extends string> {
  readonly id: string
  readonly component: C
  readonly state: string
}

const titleBar = (e: Named<"TitleBar">, s: Seed, lights = false): GalleryEntry => ({
  ...e,
  id: `titlebar-${e.id}`,
  area: "chrome",
  width: 1200,
  render: () => (
    <Scene seed={s}>
      <TitleBarFrame lights={lights} />
    </Scene>
  ),
})

const menu = (e: Named<"CommandBar">, label: string): GalleryEntry => ({
  ...e,
  id: `commandbar-${e.id}`,
  area: "chrome",
  width: 1000,
  render: () => (
    <Scene seed={{ run: true }}>
      <After selector={`nav[aria-label=Commands] [aria-label="${label}"]`} act={click}>
        <Stage h={480}>
          <div className="@container flex w-full justify-center pt-3">
            <CommandBar />
          </div>
        </Stage>
      </After>
    </Scene>
  ),
})

const pill = (e: Named<"ActivityDock">, s: Seed, h = 120): GalleryEntry => ({
  ...e,
  id: `activity-${e.id}`,
  area: "chrome",
  width: 560,
  render: () => (
    <Scene seed={s}>
      <Stage h={h}>
        <div className="absolute top-3 right-3 bottom-3 flex w-[336px] flex-col">
          <ActivityPill />
        </div>
      </Stage>
    </Scene>
  ),
})

const palette = (e: Named<"CommandPalette">, query: string): GalleryEntry => ({
  ...e,
  id: `palette-${e.id}`,
  area: "chrome",
  width: 1248,
  render: () => (
    <Scene seed={{ run: true, ui: { paletteOpen: true } }}>
      <After selector="[cmdk-input]" act={typeQuery(query)}>
        <DialogRoom>
          <CommandPalette />
        </DialogRoom>
      </After>
    </Scene>
  ),
})

const sheet = (e: Named<"ShortcutSheet">, query: string): GalleryEntry => ({
  ...e,
  id: `sheet-${e.id}`,
  area: "chrome",
  width: 1248,
  render: () => (
    <Scene seed={{ ui: { shortcutsOpen: true } }}>
      <After selector='input[aria-label="Search shortcuts"]' act={typeQuery(query)}>
        <DialogRoom>
          <ShortcutSheet />
        </DialogRoom>
      </After>
    </Scene>
  ),
})

const settings = (
  e: Named<"SettingsDialog">,
  standards: StudySnapshot["standards"],
  desktop = true,
): GalleryEntry => ({
  ...e,
  id: `settings-${e.id}`,
  area: "chrome",
  width: 1248,
  render: () => (
    <Scene
      seed={{
        ui: { settingsOpen: true },
        standards,
        ...(desktop ? { platform: "darwin" as const } : {}),
      }}
    >
      <DialogRoom>
        <SettingsDialog />
      </DialogRoom>
    </Scene>
  ),
})

/** Settings with its version row in one state of Check for Updates (running 0.1.10). */
const checkRowEntry = (
  e: Named<"UpdateCheckRow">,
  update: UpdateView["update"],
  updateCheck: CheckStatus,
): GalleryEntry => ({
  ...e,
  id: `check-updates-${e.id}`,
  area: "chrome",
  width: 1248,
  render: () => (
    <Scene
      seed={{
        ui: { settingsOpen: true },
        standards: STANDARDS_APPLIED,
        platform: "darwin",
        update: { running: "0.1.10", update },
        updateCheck,
      }}
    >
      <DialogRoom>
        <SettingsDialog />
      </DialogRoom>
    </Scene>
  ),
})

const IDLE_UPDATE = { state: "idle", checkedAt: null } as const
const NOT_ON_MAC = {
  state: "off",
  reason: "Loadpath updates itself on macOS only, for now.",
} as const

const hint = (e: Named<"HintLine">, ui: UiPatch): GalleryEntry => ({
  ...e,
  id: `hint-${e.id}`,
  area: "chrome",
  width: 960,
  render: () => (
    <Scene seed={{ run: true, ui }}>
      <Stage h={160}>
        <HintLine right={null} hasResult />
      </Stage>
    </Scene>
  ),
})

const AGENT_SET_TARGET = { cmd: SET_TARGET, by: CLAUDE } as const
const NAME_FACES: CommandJson = { cmd: "selection.name", name: "mount", target: "face.top" }

function LogoRow({ tone }: { tone: "color" | "mono" }) {
  return (
    <div className="flex items-center gap-6 rounded-lg bg-background p-4 text-foreground ring-1 ring-line">
      <Logo variant="mark" decorative={false} tone={tone} />
      <Logo variant="mark" decorative={false} tone={tone} size={32} />
      <Logo variant="wordmark" tone={tone} />
    </div>
  )
}

const tabId = (n: number) => Schema.decodeSync(TabIdSchema)(`tab-${n}`)
const studyTab = (n: number, title: string, over: Partial<TabView> = {}): TabView => ({
  id: tabId(n),
  title,
  file: `/Users/maya/studies/${title}.loadpath.json`,
  unsaved: false,
  state: "idle",
  holds: "study",
  ...over,
})
/** Tabs with the `shown`th (1-based) shown. */
const tabsOf = (shown: number, all: readonly TabView[], canReopen = false): TabsView => {
  const at = all[shown - 1]
  if (at === undefined) throw new Error(`No tab ${shown}`)
  return { before: all.slice(0, shown - 1), shown: at, after: all.slice(shown), canReopen }
}
const THREE_TABS = [
  studyTab(1, "L-bracket"),
  studyTab(2, "Robot arm link"),
  studyTab(3, "Printed hook"),
]
/** Twelve studies, more than the bar holds: the strip scrolls and » lists every tab. */
const MANY_TABS = Array.from({ length: 12 }, (_, i) =>
  studyTab(i + 1, `Bracket revision ${String.fromCharCode(65 + i)}`),
)

/** `dialog`: room below the bar for the close question, which centres in the page. */
const tabBar = (e: Named<"StudyTabs">, s: Seed, dialog = false): GalleryEntry => ({
  ...e,
  id: `studytabs-${e.id}`,
  area: "chrome",
  width: 1200,
  render: () => (
    <Scene seed={{ platform: "darwin", ...s }}>
      {!dialog ? (
        <TitleBarFrame lights />
      ) : (
        <DialogRoom>
          <TitleBarFrame lights />
        </DialogRoom>
      )}
    </Scene>
  ),
})

export const entries: readonly GalleryEntry[] = [
  // Brand mark, as the title bar and other pages use it
  {
    id: "logo-color",
    area: "chrome",
    component: "Logo",
    state: "colour: mark at 16 and 32 px, wordmark",
    width: 360,
    render: () => <LogoRow tone="color" />,
  },
  {
    id: "logo-mono",
    area: "chrome",
    component: "Logo",
    state: "mono: mark at 16 and 32 px, wordmark",
    width: 360,
    render: () => <LogoRow tone="mono" />,
  },

  // Title bar
  titleBar({ id: "connected", component: "TitleBar", state: "connected" }, {}),
  titleBar(
    { id: "reconnecting", component: "TitleBar", state: "reconnecting" },
    {
      status: { state: "reconnecting", url: CONNECTED.url, attempt: 2, retryAt: Date.now() + 4000 },
    },
  ),
  titleBar(
    { id: "disconnected", component: "TitleBar", state: "disconnected" },
    {
      status: { state: "offline", url: CONNECTED.url, reason: "The server stopped answering." },
    },
  ),
  titleBar({ id: "no-agent", component: "TitleBar", state: "no agent" }, {}),
  titleBar(
    { id: "agent-idle", component: "TitleBar", state: "agent idle" },
    { agents: ["Claude Code"], latest: AGENT_SET_TARGET },
  ),
  titleBar(
    { id: "agent-working", component: "TitleBar", state: "agent working" },
    {
      agents: ["Claude Code"],
      latest: AGENT_SET_TARGET,
      working: true,
    },
  ),
  titleBar(
    { id: "agents-paused", component: "TitleBar", state: "agents paused" },
    {
      agents: ["Claude Code"],
      latest: AGENT_SET_TARGET,
      paused: true,
    },
  ),
  titleBar(
    { id: "two-agents", component: "TitleBar", state: "two agents connected" },
    { agents: ["Claude Code", "Codex"] },
  ),
  titleBar(
    { id: "desktop", component: "TitleBar", state: "desktop, traffic lights" },
    { platform: "darwin" },
    true,
  ),
  titleBar(
    { id: "full-screen", component: "TitleBar", state: "desktop, full screen" },
    { platform: "darwin", fullScreen: true },
  ),
  titleBar(
    { id: "agents-unavailable", component: "TitleBar", state: "agent port taken" },
    {
      platform: "darwin",
      agentServer: {
        state: "failed",
        port: 7878,
        error:
          "Port 7878 is in use by another app. Quit the app that uses it, then restart Loadpath.",
      },
    },
  ),

  // Study tabs in the title bar
  tabBar(
    { id: "one", component: "StudyTabs", state: "one tab" },
    { tabs: tabsOf(1, [studyTab(1, "L-bracket")]) },
  ),
  tabBar(
    { id: "many", component: "StudyTabs", state: "idle: three tabs, the second shown" },
    { tabs: tabsOf(2, THREE_TABS, true) },
  ),
  tabBar(
    { id: "overflow", component: "StudyTabs", state: "overflow: twelve tabs, the last shown" },
    { tabs: tabsOf(12, MANY_TABS) },
  ),
  tabBar(
    { id: "long-names", component: "StudyTabs", state: "long file names: cut in the middle" },
    {
      tabs: tabsOf(2, [
        studyTab(1, "SUP-4471-02_Mounting-Bracket_Al6061-T6_RevB.loadpath"),
        studyTab(2, "SUP-4471-02_Mounting-Bracket_Al6061-T6_RevC.loadpath"),
        studyTab(3, "SUP-4471-02_Mounting-Bracket_Al6061-T6_RevC_FINAL.loadpath"),
      ]),
    },
  ),
  tabBar(
    { id: "unsaved", component: "StudyTabs", state: "unsaved changes in two tabs" },
    {
      tabs: tabsOf(1, [
        studyTab(1, "L-bracket", { unsaved: true }),
        studyTab(2, "Untitled study", { file: null, unsaved: true }),
        studyTab(3, "Printed hook"),
      ]),
    },
  ),
  tabBar(
    { id: "running", component: "StudyTabs", state: "running: a background tab solving" },
    {
      tabs: tabsOf(1, [
        studyTab(1, "L-bracket"),
        studyTab(2, "Robot arm link", { state: "running" }),
        studyTab(3, "Printed hook", { state: "running", unsaved: true }),
      ]),
    },
  ),
  tabBar(
    { id: "failed", component: "StudyTabs", state: "failed: a tab whose run failed" },
    {
      tabs: tabsOf(1, [
        studyTab(1, "L-bracket"),
        studyTab(2, "Robot arm link", { state: "failed" }),
      ]),
    },
  ),
  tabBar(
    { id: "close-question", component: "StudyTabs", state: "closing a tab with unsaved changes" },
    {
      tabs: tabsOf(1, [studyTab(1, "L-bracket", { unsaved: true }), studyTab(2, "Printed hook")]),
      askClose: true,
    },
    true,
  ),

  // Command bar
  {
    id: "commandbar-at-rest",
    area: "chrome",
    component: "CommandBar",
    state: "at rest",
    width: 1000,
    render: () => (
      <Scene seed={{ run: true }}>
        <Stage h={80}>
          <div className="@container flex w-full justify-center pt-3">
            <CommandBar />
          </div>
        </Stage>
      </Scene>
    ),
  },
  menu(
    { id: "fixtures-menu-open", component: "CommandBar", state: "Fixtures menu open" },
    "Fixtures",
  ),
  menu(
    { id: "external-loads-menu-open", component: "CommandBar", state: "External Loads menu open" },
    "External Loads",
  ),
  menu({ id: "mesh-menu-open", component: "CommandBar", state: "Mesh menu open" }, "Mesh"),
  menu({ id: "results-menu-open", component: "CommandBar", state: "Results menu open" }, "Results"),

  // Keyboard shortcuts sheet (`?`)
  sheet({ id: "all", component: "ShortcutSheet", state: "every shortcut" }, ""),
  sheet({ id: "search", component: "ShortcutSheet", state: "searched by keys: mod z" }, "mod z"),
  sheet({ id: "none", component: "ShortcutSheet", state: "no match" }, "zzzz"),
  settings(
    {
      id: "applied",
      component: "SettingsDialog",
      state: "applied: found above the study's folder",
    },
    STANDARDS_APPLIED,
  ),
  settings(
    { id: "error", component: "SettingsDialog", state: "error: the file has an error" },
    STANDARDS_BROKEN,
  ),
  settings(
    { id: "none", component: "SettingsDialog", state: "none: no standards file found" },
    { inForce: { state: "none" }, changed: null },
  ),
  settings(
    {
      id: "browser",
      component: "SettingsDialog",
      state: "in a browser: chosen in the desktop app",
    },
    STANDARDS_APPLIED,
    false,
  ),

  // Settings' version row: Check for Updates where the person asked
  checkRowEntry({ id: "idle", component: "UpdateCheckRow", state: "idle" }, IDLE_UPDATE, {
    state: "idle",
  }),
  checkRowEntry(
    { id: "checking", component: "UpdateCheckRow", state: "checking: disabled" },
    { state: "checking" },
    { state: "checking" },
  ),
  checkRowEntry({ id: "latest", component: "UpdateCheckRow", state: "up to date" }, IDLE_UPDATE, {
    state: "answered",
    answer: { state: "latest", running: "0.1.10" },
  }),
  checkRowEntry(
    { id: "available", component: "UpdateCheckRow", state: "available: Install" },
    { state: "available", version: "0.2.0" },
    { state: "answered", answer: { state: "available", version: "0.2.0" } },
  ),
  checkRowEntry(
    { id: "failed", component: "UpdateCheckRow", state: "failed: Try again" },
    { state: "failed", stage: "check", error: "offline", retryAt: ago(-3_600_000) },
    {
      state: "answered",
      answer: {
        state: "failed",
        error: "Couldn't reach the update server. Check your connection and try again.",
      },
    },
  ),
  checkRowEntry(
    {
      id: "download",
      component: "UpdateCheckRow",
      state: "Windows and Linux: Download from GitHub",
    },
    NOT_ON_MAC,
    { state: "answered", answer: { state: "download", version: "0.2.0" } },
  ),

  // Hint line at the canvas's foot
  hint({ id: "probing", component: "HintLine", state: "probing" }, { mode: { kind: "probing" } }),
  hint(
    { id: "editing", component: "HintLine", state: "editing a load: click faces" },
    { mode: { kind: "editing", editor: { kind: "load", target: { new: "force" } } } },
  ),
  hint(
    { id: "scrubbing", component: "HintLine", state: "scrubbing a value" },
    {
      mode: { kind: "editing", editor: { kind: "load", target: { new: "force" } } },
      gesture: "scrubbing",
    },
  ),

  // ⌘K palette
  palette({ id: "empty", component: "CommandPalette", state: "empty" }, ""),
  palette({ id: "filtered", component: "CommandPalette", state: "filtered" }, "fix"),
  palette({ id: "no-results", component: "CommandPalette", state: "no results" }, "zzzz"),

  // Activity pill
  pill({ id: "idle", component: "ActivityDock", state: "idle" }, {}),
  pill(
    { id: "human", component: "ActivityDock", state: "latest human action" },
    { latest: { cmd: SET_TARGET, by: YOU } },
  ),
  pill(
    { id: "agent", component: "ActivityDock", state: "latest agent action" },
    { agents: ["Claude Code"], latest: AGENT_SET_TARGET },
  ),
  pill(
    { id: "working", component: "ActivityDock", state: "auto-peek while an agent works" },
    {
      agents: ["Claude Code"],
      latest: AGENT_SET_TARGET,
      working: true,
    },
  ),
  {
    id: "activity-working-holds-width",
    area: "chrome",
    component: "ActivityDock",
    state: "agent works: a shorter sentence keeps the wider pill",
    width: 560,
    render: () => (
      <Scene seed={{ agents: ["Claude Code"], latest: AGENT_SET_TARGET, working: true }}>
        <Stage h={120}>
          <div className="absolute top-3 right-3 bottom-3 flex w-[336px] flex-col">
            <ActivityPill />
          </div>
        </Stage>
        <ThenAgent cmd={NAME_FACES} />
      </Scene>
    ),
  },
  pill(
    { id: "paused", component: "ActivityDock", state: "agents paused" },
    {
      agents: ["Claude Code"],
      latest: AGENT_SET_TARGET,
      paused: true,
    },
  ),
  {
    id: "activity-feed",
    area: "chrome",
    component: "ActivityDock",
    state: "expanded feed",
    width: 560,
    render: () => (
      <Scene
        seed={{
          agents: ["Claude Code"],
          latest: AGENT_SET_TARGET,
          run: true,
          ui: { activityOpen: true },
        }}
      >
        <Stage h={600}>
          <div className="absolute top-3 right-3 bottom-3 flex w-[336px] flex-col">
            <ActivityPill />
          </div>
        </Stage>
      </Scene>
    ),
  },

  // Empty state
  {
    id: "empty-no-part",
    area: "chrome",
    component: "EmptyState",
    state: "no part",
    width: 900,
    render: () => (
      <Stage h={480}>
        <EmptyState dragging={false} />
      </Stage>
    ),
  },
  {
    id: "empty-dropping",
    area: "chrome",
    component: "EmptyState",
    state: "dropping a file",
    width: 900,
    render: () => (
      <Stage h={480}>
        <EmptyState dragging />
      </Stage>
    ),
  },

  // Dialogs
  {
    id: "dialog-connect-agent",
    area: "chrome",
    component: "ConnectAgentDialog",
    state: "open",
    width: 1248,
    render: () => (
      <Scene seed={{ ui: { connectAgentOpen: true } }}>
        <DialogRoom>
          <ConnectAgentDialog />
        </DialogRoom>
      </Scene>
    ),
  },
  {
    id: "dialog-connect-agent-desktop",
    area: "chrome",
    component: "ConnectAgentDialog",
    state: "in the desktop app",
    width: 1248,
    render: () => (
      <Scene seed={{ platform: "darwin", ui: { connectAgentOpen: true } }}>
        <DialogRoom>
          <ConnectAgentDialog />
        </DialogRoom>
      </Scene>
    ),
  },
  {
    id: "dialog-open-part",
    area: "chrome",
    component: "OpenPartDialog",
    state: "path",
    width: 1248,
    render: () => (
      <Scene seed={{ geometry: false, ui: { openPart: { path: "bracket-v2.step" } } }}>
        <DialogRoom>
          <OpenPartDialog />
        </DialogRoom>
      </Scene>
    ),
  },
  {
    id: "dialog-restore",
    area: "chrome",
    component: "RestoreDialog",
    state: "unsaved changes an earlier launch left behind",
    width: 1248,
    render: () => (
      <Scene seed={{ geometry: false }}>
        <DialogRoom>
          <RestoreDialog
            question="Restore unsaved changes from 9:11 PM?"
            onRestore={() => undefined}
            onDiscard={() => undefined}
          />
        </DialogRoom>
      </Scene>
    ),
  },
  {
    id: "dialog-open-part-error",
    area: "chrome",
    component: "OpenPartDialog",
    state: "error: not a STEP path",
    width: 1248,
    render: () => (
      <Scene seed={{ geometry: false, ui: { openPart: { path: "bracket-v2.sldprt" } } }}>
        <DialogRoom>
          <OpenPartDialog />
        </DialogRoom>
      </Scene>
    ),
  },

  {
    id: "dialog-open-part-refused",
    area: "chrome",
    component: "OpenPartDialog",
    state: "error: the server refused the path",
    width: 1248,
    render: () => (
      <Scene
        seed={{
          geometry: false,
          refuseImport: true,
          ui: { openPart: { path: "parts/bracket-v2.step" } },
        }}
      >
        <After selector="[role=dialog] button[type=submit]" act={click}>
          <DialogRoom>
            <OpenPartDialog />
          </DialogRoom>
        </After>
      </Scene>
    ),
  },

  // The app's own update: a button in the title bar, only while there is one to act on
  titleBar(
    { id: "update-available", component: "TitleBar", state: "update available" },
    { platform: "darwin", update: AVAILABLE },
    true,
  ),
  {
    id: "titlebar-update-narrow",
    area: "chrome",
    component: "TitleBar",
    state: "update downloading, narrow window: the button keeps only its icon",
    width: 600,
    render: () => (
      <Scene
        seed={{
          platform: "darwin",
          update: updateAt({ state: "downloading", version: "0.2.0", percent: 42 }),
        }}
      >
        <TitleBarFrame lights />
      </Scene>
    ),
  },
  {
    id: "update-available",
    area: "chrome",
    component: "UpdatePill",
    state: "available: Install, Skip this version or Later",
    width: 400,
    render: () => <UpdateRoom update={AVAILABLE} />,
  },
  {
    id: "update-downloading",
    area: "chrome",
    component: "UpdatePill",
    state: "downloading: progress",
    width: 400,
    render: () => (
      <UpdateRoom update={updateAt({ state: "downloading", version: "0.2.0", percent: 42 })} />
    ),
  },
  {
    id: "update-ready",
    area: "chrome",
    component: "UpdatePill",
    state: "ready: Restart or Later",
    width: 400,
    render: () => <UpdateRoom update={READY} />,
  },
  {
    id: "update-asked",
    area: "chrome",
    component: "UpdatePill",
    state: "ready, asked by an agent: Restart or Not now",
    width: 400,
    render: () => (
      <UpdateRoom
        update={updateAt({
          state: "ready",
          version: "0.2.0",
          asked: { by: "Claude Code", at: ago(0) },
        })}
      />
    ),
  },
  {
    id: "update-refused",
    area: "chrome",
    component: "UpdatePill",
    state: "ready, restart refused: a run is going",
    width: 400,
    render: () => (
      <UpdateRoom
        update={READY}
        refusal="Bracket is running. Restart when it finishes; the update also installs when you quit."
      />
    ),
  },
  {
    id: "update-restarting",
    area: "chrome",
    component: "UpdatePill",
    state: "restarting",
    width: 400,
    render: () => <UpdateRoom update={updateAt({ state: "restarting", version: "0.2.0" })} />,
  },
  {
    id: "update-failed",
    area: "chrome",
    component: "UpdatePill",
    state: "failed: the download, with Retry",
    width: 400,
    render: () => (
      <UpdateRoom
        update={updateAt({
          state: "failed",
          stage: "download",
          version: "0.2.0",
          error:
            "Loadpath could not reach the update server. Check the internet connection, then retry.",
          retryAt: ago(-3_600_000),
        })}
      />
    ),
  },
  {
    id: "update-install-failed",
    area: "chrome",
    component: "UpdatePill",
    state: "failed: the restart to install never came, with Retry",
    width: 400,
    render: () => (
      <UpdateRoom
        update={updateAt({
          state: "failed",
          stage: "install",
          version: "0.2.0",
          error: "Loadpath did not restart to install it. Try again, or quit and reopen Loadpath.",
          retryAt: ago(0),
        })}
      />
    ),
  },

  // Workspace
  {
    id: "workspace-at-rest",
    area: "chrome",
    component: "Workspace",
    state: "at rest after a run",
    width: 1248,
    render: () => (
      <Scene seed={{ run: true }}>
        <div className="h-[820px] overflow-hidden rounded-lg ring-1 ring-line [&>div]:h-full">
          <Workspace />
        </div>
      </Scene>
    ),
  },
  {
    // The desktop window's smallest height (apps/desktop window.ts minHeight): the tree scrolls
    // so the legend keeps its notes and controls above the triad.
    id: "workspace-short-window",
    area: "chrome",
    component: "Workspace",
    state: "after a run, in the shortest window",
    width: 1248,
    render: () => (
      <Scene seed={{ run: true }}>
        <div className="h-[600px] overflow-hidden rounded-lg ring-1 ring-line [&>div]:h-full">
          <Workspace />
        </div>
      </Scene>
    ),
  },
]
