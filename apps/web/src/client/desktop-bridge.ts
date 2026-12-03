import { Option, Schema } from "effect"

/**
 * What the Electron preload (apps/desktop) exposes on `window.loadpathDesktop` through
 * contextBridge. The renderer is sandboxed, so this object is the only way it learns where the
 * in-process core server listens and how to reach native features.
 *
 * The web app parses it once at startup (`readDesktopBridge`); nothing else touches `window`.
 */

export const AGENT_PORT = 7878

export const AgentAccessSchema = Schema.Struct({
  /** The "Let AI agents connect" preference. */
  enabled: Schema.Boolean,
  /** Fixed port agents attach to with `loadpath mcp --connect 127.0.0.1:7878`. */
  port: Schema.Finite,
  /** True while the agent listener is bound. False when disabled or when the port is taken. */
  listening: Schema.Boolean,
  /** Agent connections currently open on the agent port. */
  clients: Schema.Finite,
  /** While true, agent requests on the agent port are held (not forwarded) until resumed. */
  paused: Schema.Boolean,
  /** Why the listener is not running although enabled ("Port 7878 is in use by another app."). */
  error: Schema.NullOr(Schema.String),
})
export type AgentAccess = typeof AgentAccessSchema.Type

const ServerInfoSchema = Schema.Struct({
  /** ws://127.0.0.1:<port>/ of the in-process core server. */
  url: Schema.String.check(Schema.isPattern(/^ws:\/\/127\.0\.0\.1:\d+\/?$/)),
  /** Bearer token generated at launch; required by the server for WS and blob requests. */
  token: Schema.NonEmptyString,
})

/** The plain data part of the bridge, decoded with a schema. */
const BridgeDataSchema = Schema.Struct({
  version: Schema.Literal(1),
  platform: Schema.Literals(["darwin", "win32", "linux"]),
  server: ServerInfoSchema,
})

export interface DesktopBridge extends Schema.Schema.Type<typeof BridgeDataSchema> {
  /** Native open dialog filtered to STEP files; resolves to an absolute path or null if cancelled. */
  readonly openStepDialog: () => Promise<string | null>
  /** Absolute path of a dropped File (Electron webUtils.getPathForFile); "" when unknown. */
  readonly pathForFile: (file: File) => string
  /** Follow the UI theme: native theme, the window's first paint, caption button colours. */
  readonly setTheme: (theme: "dark" | "light") => void
  /** A solve is running: closing the window hides it instead of quitting. */
  readonly setBusy: (busy: boolean) => void
  /** A run ended: the Dock bounces (and counts a failure) when the window is not in front. */
  readonly runFinished: (ok: boolean) => void
  /** Whether the window is in full screen, where macOS hides the traffic lights. */
  readonly fullScreen: {
    readonly get: () => Promise<unknown>
    /** Called on every change; returns an unsubscribe function. */
    readonly onChange: (listener: (fullScreen: unknown) => void) => () => void
  }
  readonly agentAccess: {
    readonly get: () => Promise<unknown>
    readonly set: (enabled: boolean) => Promise<unknown>
    /** Hold (true) or release (false) agent requests; resolves to the new AgentAccess. */
    readonly setPaused: (paused: boolean) => Promise<unknown>
    /** Called on every change; returns an unsubscribe function. */
    readonly onChange: (listener: (status: unknown) => void) => () => void
  }
}

const isFn = (v: unknown): v is (...args: never[]) => unknown => typeof v === "function"
const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null ? (v as Record<string, unknown>) : null

/** Decode the preload's object; null outside Electron or when it does not match this contract. */
export function parseDesktopBridge(raw: unknown): DesktopBridge | null {
  const r = rec(raw)
  if (r === null) return null
  const data = Schema.decodeUnknownOption(BridgeDataSchema)(r)
  const agent = rec(r["agentAccess"])
  const fullScreen = rec(r["fullScreen"])
  if (
    Option.isNone(data) ||
    !isFn(r["openStepDialog"]) ||
    !isFn(r["pathForFile"]) ||
    !isFn(r["setTheme"]) ||
    !isFn(r["setBusy"]) ||
    !isFn(r["runFinished"]) ||
    fullScreen === null ||
    !isFn(fullScreen["get"]) ||
    !isFn(fullScreen["onChange"]) ||
    agent === null ||
    !isFn(agent["get"]) ||
    !isFn(agent["set"]) ||
    !isFn(agent["setPaused"]) ||
    !isFn(agent["onChange"])
  ) {
    console.error("window.loadpathDesktop does not match the bridge contract; ignoring it.")
    return null
  }
  return raw as DesktopBridge
}

export const decodeAgentAccess = (raw: unknown): AgentAccess | null => {
  const decoded = Schema.decodeUnknownOption(AgentAccessSchema)(raw)
  return Option.getOrNull(decoded)
}

declare global {
  interface Window {
    readonly loadpathDesktop?: unknown
  }
}

export const readDesktopBridge = (): DesktopBridge | null =>
  typeof window === "undefined" ? null : parseDesktopBridge(window.loadpathDesktop)
