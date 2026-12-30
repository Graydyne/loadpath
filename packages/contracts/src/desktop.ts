import { Schema } from "effect"
import { DESKTOP_CHANNELS as C } from "./desktop-channels"
import { CheckAnswerSchema, RestartAnswerSchema, UpdateViewSchema } from "./updates"

/**
 * The Electron IPC between the desktop main process and its preload: one table, built on the
 * schema-free DESKTOP_CHANNELS. Main decodes every argument with the entry's `arg` schema
 * (`handle`); the preload only forwards; the web app's bridge decodes replies with `reply` and
 * pushed values with `arg`.
 */

/** Fixed loopback port agents attach to with `loadpath mcp --connect 127.0.0.1:7878`. */
export const AGENT_PORT = 7878

/**
 * The smallest window the desktop app allows, px: narrower, the right dock no longer fits beside
 * the study tree and a proposal's words cover the part it is about. Half of a 13-inch MacBook's
 * screen is 735, or 723 with macOS's gaps between tiled windows.
 */
export const MIN_WINDOW = { width: 700, height: 600 } as const

/**
 * The agent server the desktop app opens at launch, always, on 127.0.0.1:AGENT_PORT behind a
 * per-launch token. Bootstrap carries it as it was when the window opened; `agentServerChanged`
 * pushes every change after (a token file that cannot be kept, Reconnect Agents).
 */
export const AgentServerSchema = Schema.Union([
  Schema.Struct({
    state: Schema.Literal("listening"),
    port: Schema.Int,
    /** What keeps agents from the token, in a sentence ("Could not write …"); null when nothing. */
    problem: Schema.NullOr(Schema.String),
  }),
  /** It could not listen; `error` says why and what to do, in whole sentences to show as they are. */
  Schema.Struct({ state: Schema.Literal("failed"), port: Schema.Int, error: Schema.String }),
])
export type AgentServer = typeof AgentServerSchema.Type

/**
 * The agents Loadpath can connect itself to by writing their MCP config (`loadpath mcp setup`,
 * and the Connect your agent dialog), in the order the dialog lists them: Claude Desktop first, as it
 * needs no terminal. Each has a documented user-level config file.
 */
export const AGENT_CLIENTS = ["claude-desktop", "claude", "cursor", "codex", "gemini"] as const
export const AgentClientSchema = Schema.Literals(AGENT_CLIENTS)
export type AgentClient = typeof AgentClientSchema.Type

/** One agent as the dialog lists it. */
export const AgentClientStatusSchema = Schema.Struct({
  client: AgentClientSchema,
  /** "Claude Code". */
  label: Schema.String,
  /** Its config folder or its app is on this computer. */
  found: Schema.Boolean,
  /**
   * `connected`: its config starts a Loadpath connector that is there. `broken`: it names one that
   * is gone. `none`: no Loadpath entry. `unreadable`: the file is not valid, and is left alone.
   */
  state: Schema.Literals(["connected", "broken", "none", "unreadable"]),
  /** Its config file. */
  path: Schema.String,
  /** Why the file is unreadable, in a sentence; null otherwise. */
  problem: Schema.NullOr(Schema.String),
})
export type AgentClientStatus = typeof AgentClientStatusSchema.Type

export const AgentClientsSchema = Schema.Struct({
  clients: Schema.Array(AgentClientStatusSchema),
  /**
   * What this launch repaired, a sentence each: Loadpath entries that named a connector that was
   * gone or old now name this app's.
   */
  repaired: Schema.Array(Schema.String),
})
export type AgentClients = typeof AgentClientsSchema.Type

/** Connect or Disconnect: the agents after it, and what happened in a sentence. */
export const AgentClientAnswerSchema = Schema.Struct({
  clients: Schema.Array(AgentClientStatusSchema),
  ok: Schema.Boolean,
  /** Done: what to do for the agent to notice ("Start a new Claude Code session…"). Not: why. */
  said: Schema.String,
})
export type AgentClientAnswer = typeof AgentClientAnswerSchema.Type

/** What the preload needs from main before the page runs. */
export const BootstrapSchema = Schema.Struct({
  platform: Schema.Literals(["darwin", "win32", "linux"]),
  server: Schema.Struct({
    /** ws://127.0.0.1:<port>/ of the in-process core server. */
    url: Schema.String.check(Schema.isPattern(/^ws:\/\/127\.0\.0\.1:\d+\/$/)),
    /** Bearer token generated at launch; required by the server for WS and blob requests. */
    token: Schema.NonEmptyString,
  }),
  agentServer: AgentServerSchema,
})
export type Bootstrap = typeof BootstrapSchema.Type

export const ThemeSchema = Schema.Literals(["dark", "light"])

type IpcKind = (typeof C)[keyof typeof C]["kind"]

interface IpcEntry {
  readonly channel: string
  readonly kind: IpcKind
  readonly arg: Schema.Top
  readonly reply: Schema.Top
}

const None = Schema.Undefined

export const DESKTOP_IPC = {
  bootstrap: { ...C.bootstrap, arg: None, reply: BootstrapSchema },
  /** Absolute path of the chosen STEP file, or null when cancelled. */
  openStepDialog: { ...C.openStepDialog, arg: None, reply: Schema.NullOr(Schema.String) },
  /** Follow the UI theme: native theme, the window's first paint, caption button colours. */
  setTheme: { ...C.setTheme, arg: ThemeSchema, reply: None },
  fullScreenGet: { ...C.fullScreenGet, arg: None, reply: Schema.Boolean },
  fullScreenChanged: { ...C.fullScreenChanged, arg: Schema.Boolean, reply: None },
  agentServerChanged: { ...C.agentServerChanged, arg: AgentServerSchema, reply: None },
  /** Write the token file again and restart the agent server on the same port. */
  reconnectAgents: { ...C.reconnectAgents, arg: None, reply: AgentServerSchema },
  /** The agents Loadpath can connect to, and what this launch repaired in their configs. */
  agentClientsGet: { ...C.agentClientsGet, arg: None, reply: AgentClientsSchema },
  /** Write the agent's config to start this app's connector; other servers are kept. */
  agentClientConnect: {
    ...C.agentClientConnect,
    arg: AgentClientSchema,
    reply: AgentClientAnswerSchema,
  },
  /** Remove Loadpath's entry from the agent's config; other servers are kept. */
  agentClientDisconnect: {
    ...C.agentClientDisconnect,
    arg: AgentClientSchema,
    reply: AgentClientAnswerSchema,
  },
  /** The app's update as it is now; `updateChanged` pushes every change after. */
  updateGet: { ...C.updateGet, arg: None, reply: UpdateViewSchema },
  updateChanged: { ...C.updateChanged, arg: UpdateViewSchema, reply: None },
  /** Restart to install the downloaded update: asks about unsaved tabs, refuses during a run. */
  updateRestart: { ...C.updateRestart, arg: None, reply: RestartAnswerSchema },
  /** The person dismissed the update line ("Later"): an agent's request to restart is answered. */
  updateDismiss: { ...C.updateDismiss, arg: None, reply: None },
  /** The person chose Install, or Retry after a failed download: download the available update. */
  updateDownload: { ...C.updateDownload, arg: None, reply: None },
  /** The person chose Skip this version: it is not offered again; a newer one is. */
  updateSkip: { ...C.updateSkip, arg: None, reply: None },
  /** The person asked to check for updates now; a check already running is joined, not repeated. */
  updateCheck: { ...C.updateCheck, arg: None, reply: CheckAnswerSchema },
  /** Check for Updates in the app menu, while this window shows Settings: check, and say it there. */
  updateCheckRequested: { ...C.updateCheckRequested, arg: None, reply: None },
  /** Whether this window shows update checks itself now (Settings is open), so the menu's go there. */
  updateCheckHere: { ...C.updateCheckHere, arg: Schema.Boolean, reply: None },
  /** Show a project's study file in Finder (the lobby's Show in Finder). Only study files. */
  showInFolder: {
    ...C.showInFolder,
    arg: Schema.String.check(Schema.isPattern(/\.loadpath\.json$/i)),
    reply: None,
  },
  /**
   * Choose the company standards file (Settings, Choose…): the path, kept in the preferences for
   * every later launch, or null when cancelled. The page then sends standards.use with it.
   */
  standardsChoose: { ...C.standardsChoose, arg: None, reply: Schema.NullOr(Schema.String) },
  /** Open a standards file in the person's editor (Settings, Open). Only .json and .jsonc files. */
  standardsOpen: {
    ...C.standardsOpen,
    arg: Schema.String.check(Schema.isPattern(/\.jsonc?$/i)),
    reply: None,
  },
  /** Show a standards file in Finder (its error toast, Settings). Only .json and .jsonc files. */
  standardsReveal: {
    ...C.standardsReveal,
    arg: Schema.String.check(Schema.isPattern(/\.jsonc?$/i)),
    reply: None,
  },
} as const satisfies { [N in keyof typeof C]: IpcEntry }

export type DesktopIpc = typeof DESKTOP_IPC
export type IpcName = keyof DesktopIpc
export type IpcKindOf<N extends IpcName> = DesktopIpc[N]["kind"]
/** The entries of the given kinds. */
export type IpcNameOf<K extends IpcKind> = {
  [N in IpcName]: IpcKindOf<N> extends K ? N : never
}[IpcName]
export type IpcArg<N extends IpcName> = DesktopIpc[N]["arg"]["Type"]
export type IpcReply<N extends IpcName> = DesktopIpc[N]["reply"]["Type"]

type Args<A> = [A] extends [undefined] ? [] : [arg: A]

/** The renderer-side function of each kind; replies arrive undecoded. */
export interface RendererCalls<A> {
  readonly sync: () => unknown
  readonly invoke: (...args: Args<A>) => Promise<unknown>
  readonly send: (...args: Args<A>) => void
  /** Called on every push; returns an unsubscribe function. */
  readonly push: (listener: (value: unknown) => void) => () => void
}

/** What the preload exposes for entry `N`. */
export type RendererCall<N extends IpcName> = RendererCalls<IpcArg<N>>[IpcKindOf<N>]
