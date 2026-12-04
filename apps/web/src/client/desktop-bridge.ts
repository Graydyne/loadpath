import {
  type AgentAccess,
  type Bootstrap,
  BootstrapSchema,
  DESKTOP_IPC,
  type DesktopIpc,
  type IpcArg,
  type IpcNameOf,
  type IpcReply,
  type RendererCall,
} from "@loadpath/contracts/desktop"
import { Option, Schema } from "effect"

/**
 * What the Electron preload (apps/desktop) exposes on `window.loadpathDesktop` through
 * contextBridge, per the DESKTOP_IPC table in @loadpath/contracts/desktop. The renderer is
 * sandboxed, so this object is the only way it learns where the in-process core server listens and
 * how to reach native features.
 *
 * The web app parses it once at startup (`readDesktopBridge`), decoding every reply here; nothing
 * else touches `window`.
 */

export { AGENT_PORT, type AgentAccess } from "@loadpath/contracts/desktop"

/** The plain data part of the bridge: the preload passes main's bootstrap through undecoded. */
const BridgeDataSchema = Schema.Struct({ version: Schema.Literal(1), bootstrap: BootstrapSchema })

type Listen<A> = (listener: (value: A) => void) => () => void

export interface DesktopBridge extends Bootstrap {
  readonly version: 1
  /** Native open dialog filtered to STEP files; an absolute path, or null if cancelled. */
  readonly openStepDialog: () => Promise<string | null>
  /** Absolute path of a dropped File (Electron webUtils.getPathForFile); "" when unknown. */
  readonly pathForFile: (file: File) => string
  readonly setTheme: RendererCall<"setTheme">
  /** Whether the window is in full screen, where macOS hides the traffic lights. */
  readonly fullScreen: {
    readonly get: () => Promise<boolean | null>
    readonly onChange: Listen<boolean>
  }
  readonly agentAccess: {
    readonly get: () => Promise<AgentAccess | null>
    readonly set: (enabled: boolean) => Promise<AgentAccess | null>
    readonly onChange: Listen<AgentAccess>
  }
}

// A preload function: its arguments follow DesktopBridge; what it returns is decoded below.
type Fn = (...args: unknown[]) => unknown
const isFn = (v: unknown): v is Fn => typeof v === "function"
const rec = (v: unknown): Record<string, unknown> | null =>
  typeof v === "object" && v !== null ? (v as Record<string, unknown>) : null

const decoder =
  <S extends Schema.ConstraintDecoder<unknown>>(schema: S) =>
  (raw: unknown): S["Type"] | null =>
    Option.getOrNull(Schema.decodeUnknownOption(schema)(raw))

/** An invoke entry: the reply decoded with its schema, null when it does not match. */
const invoker = <N extends IpcNameOf<"invoke">>(name: N, f: Fn) => {
  const reply: DesktopIpc[N]["reply"] = DESKTOP_IPC[name].reply
  const decode = decoder(reply)
  return async (...args: unknown[]): Promise<IpcReply<N> | null> => decode(await f(...args))
}

/** A push entry: listeners get only payloads that decode. */
const listener =
  <N extends IpcNameOf<"push">>(name: N, on: Fn): Listen<IpcArg<N>> =>
  (listen) => {
    const payload: DesktopIpc[N]["arg"] = DESKTOP_IPC[name].arg
    const decode = decoder(payload)
    const off = on((raw: unknown) => {
      const value = decode(raw)
      if (value !== null) listen(value)
    })
    return () => {
      if (isFn(off)) off()
    }
  }

/** Decode the preload's object; null outside Electron or when it does not match this contract. */
export function parseDesktopBridge(raw: unknown): DesktopBridge | null {
  const r = rec(raw)
  const data = Schema.decodeUnknownOption(BridgeDataSchema)(raw)
  const fullScreen = rec(r?.["fullScreen"])
  const agent = rec(r?.["agentAccess"])
  const f = {
    openStepDialog: r?.["openStepDialog"],
    pathForFile: r?.["pathForFile"],
    setTheme: r?.["setTheme"],
    fullScreenGet: fullScreen?.["get"],
    fullScreenOn: fullScreen?.["onChange"],
    agentGet: agent?.["get"],
    agentSet: agent?.["set"],
    agentOn: agent?.["onChange"],
  }
  if (
    Option.isNone(data) ||
    !isFn(f.openStepDialog) ||
    !isFn(f.pathForFile) ||
    !isFn(f.setTheme) ||
    !isFn(f.fullScreenGet) ||
    !isFn(f.fullScreenOn) ||
    !isFn(f.agentGet) ||
    !isFn(f.agentSet) ||
    !isFn(f.agentOn)
  ) {
    if (r !== null) console.error("window.loadpathDesktop does not match the bridge contract.")
    return null
  }
  const pathForFile = f.pathForFile
  const setTheme = f.setTheme
  const agentSet = invoker("agentAccessSet", f.agentSet)
  return {
    version: data.value.version,
    ...data.value.bootstrap,
    openStepDialog: invoker("openStepDialog", f.openStepDialog),
    pathForFile: (file) => decoder(Schema.String)(pathForFile(file)) ?? "",
    setTheme: (theme) => void setTheme(theme),
    fullScreen: {
      get: invoker("fullScreenGet", f.fullScreenGet),
      onChange: listener("fullScreenChanged", f.fullScreenOn),
    },
    agentAccess: {
      get: invoker("agentAccessGet", f.agentGet),
      set: (enabled) => agentSet(enabled),
      onChange: listener("agentAccessChanged", f.agentOn),
    },
  }
}

declare global {
  interface Window {
    readonly loadpathDesktop?: unknown
  }
}

export const readDesktopBridge = (): DesktopBridge | null =>
  typeof window === "undefined" ? null : parseDesktopBridge(window.loadpathDesktop)
