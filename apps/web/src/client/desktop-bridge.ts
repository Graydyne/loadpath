import {
  type AgentClient,
  type AgentClientAnswer,
  type AgentClients,
  type AgentServer,
  type Bootstrap,
  BootstrapSchema,
  DESKTOP_IPC,
  type DesktopIpc,
  type IpcArg,
  type IpcNameOf,
  type IpcReply,
  type RendererCall,
} from "@loadpath/contracts/desktop"
import type { CheckAnswer, RestartAnswer, UpdateView } from "@loadpath/contracts"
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

export {
  AGENT_PORT,
  type AgentClient,
  type AgentClientStatus,
  type AgentServer,
} from "@loadpath/contracts/desktop"
export type { UpdateView } from "@loadpath/contracts"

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
  /** Show a study file in Finder; absent from an older preload. */
  readonly showInFolder?: (path: string) => void
  /** The company standards file: choose one (kept for later launches), or open it to edit. */
  readonly standards?: {
    readonly choose: () => Promise<string | null>
    readonly open: (path: string) => void
    /** Show the file in Finder. */
    readonly reveal: (path: string) => void
  }
  /** Whether the window is in full screen, where macOS hides the traffic lights. */
  readonly fullScreen: {
    readonly get: () => Promise<boolean | null>
    readonly onChange: Listen<boolean>
  }
  /** The agent server after launch (`agentServer` is its status when the page opened). */
  readonly agents: {
    readonly onChange: Listen<AgentServer>
    /** Reconnect Agents: the new status, or null when main refused. */
    readonly reconnect: () => Promise<AgentServer | null>
    /** The agents Loadpath can connect to, and what this launch repaired; null when refused. */
    readonly clients: () => Promise<AgentClients | null>
    /** Write the agent's config to start this app; null when main refused. */
    readonly connect: (client: AgentClient) => Promise<AgentClientAnswer | null>
    /** Remove Loadpath from the agent's config; null when main refused. */
    readonly disconnect: (client: AgentClient) => Promise<AgentClientAnswer | null>
  }
  /** The app's own update: offered in the title bar, downloaded on Install, installed on Restart or quit. */
  readonly updates: {
    /** The update now; null when main refused. */
    readonly get: () => Promise<UpdateView | null>
    readonly onChange: Listen<UpdateView>
    /** Restart to install it: main asks about unsaved tabs and refuses during a run. */
    readonly restart: () => Promise<RestartAnswer | null>
    /** The person put the update off (Later): an agent's request to restart is answered. */
    readonly dismiss: () => void
    /** The person chose Install, or Retry after a failed download. */
    readonly download: () => void
    /** The person chose Skip this version. */
    readonly skip: () => void
    /** Check for Updates: what it found; null when main refused. A running check is joined. */
    readonly check: () => Promise<CheckAnswer | null>
    /** The app menu's Check for Updates, sent here while this window shows Settings. */
    readonly onCheckRequested: Listen<undefined>
    /** Whether this window shows update checks itself now (Settings is open). */
    readonly checkHere: (here: boolean) => void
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
  const agents = rec(r?.["agents"])
  const updates = rec(r?.["updates"])
  const standards = rec(r?.["standards"])
  const f = {
    openStepDialog: r?.["openStepDialog"],
    pathForFile: r?.["pathForFile"],
    setTheme: r?.["setTheme"],
    showInFolder: r?.["showInFolder"],
    standardsChoose: standards?.["choose"],
    standardsOpen: standards?.["open"],
    standardsReveal: standards?.["reveal"],
    fullScreenGet: fullScreen?.["get"],
    fullScreenOn: fullScreen?.["onChange"],
    agentsOn: agents?.["onChange"],
    agentsReconnect: agents?.["reconnect"],
    agentsClients: agents?.["clients"],
    agentsConnect: agents?.["connect"],
    agentsDisconnect: agents?.["disconnect"],
    updatesGet: updates?.["get"],
    updatesOn: updates?.["onChange"],
    updatesRestart: updates?.["restart"],
    updatesDismiss: updates?.["dismiss"],
    updatesDownload: updates?.["download"],
    updatesSkip: updates?.["skip"],
    updatesCheck: updates?.["check"],
    updatesOnCheckRequested: updates?.["onCheckRequested"],
    updatesCheckHere: updates?.["checkHere"],
  }
  if (
    Option.isNone(data) ||
    !isFn(f.openStepDialog) ||
    !isFn(f.pathForFile) ||
    !isFn(f.setTheme) ||
    !isFn(f.fullScreenGet) ||
    !isFn(f.fullScreenOn) ||
    !isFn(f.agentsOn) ||
    !isFn(f.agentsReconnect) ||
    !isFn(f.agentsClients) ||
    !isFn(f.agentsConnect) ||
    !isFn(f.agentsDisconnect) ||
    !isFn(f.updatesGet) ||
    !isFn(f.updatesOn) ||
    !isFn(f.updatesRestart) ||
    !isFn(f.updatesDismiss) ||
    !isFn(f.updatesDownload) ||
    !isFn(f.updatesSkip) ||
    !isFn(f.updatesCheck) ||
    !isFn(f.updatesOnCheckRequested) ||
    !isFn(f.updatesCheckHere)
  ) {
    if (r !== null) console.error("window.loadpathDesktop does not match the bridge contract.")
    return null
  }
  const pathForFile = f.pathForFile
  const setTheme = f.setTheme
  const dismiss = f.updatesDismiss
  const download = f.updatesDownload
  const skip = f.updatesSkip
  const checkHere = f.updatesCheckHere
  const showInFolder = f.showInFolder
  const standardsChoose = f.standardsChoose
  const standardsOpen = f.standardsOpen
  const standardsReveal = f.standardsReveal
  return {
    ...(isFn(showInFolder) ? { showInFolder: (path: string) => void showInFolder(path) } : {}),
    ...(isFn(standardsChoose) && isFn(standardsOpen) && isFn(standardsReveal)
      ? {
          standards: {
            choose: async () => (await invoker("standardsChoose", standardsChoose)()) ?? null,
            open: (path: string) => void standardsOpen(path),
            reveal: (path: string) => void standardsReveal(path),
          },
        }
      : {}),
    version: data.value.version,
    ...data.value.bootstrap,
    openStepDialog: invoker("openStepDialog", f.openStepDialog),
    pathForFile: (file) => decoder(Schema.String)(pathForFile(file)) ?? "",
    setTheme: (theme) => void setTheme(theme),
    fullScreen: {
      get: invoker("fullScreenGet", f.fullScreenGet),
      onChange: listener("fullScreenChanged", f.fullScreenOn),
    },
    agents: {
      onChange: listener("agentServerChanged", f.agentsOn),
      reconnect: invoker("reconnectAgents", f.agentsReconnect),
      clients: invoker("agentClientsGet", f.agentsClients),
      connect: invoker("agentClientConnect", f.agentsConnect),
      disconnect: invoker("agentClientDisconnect", f.agentsDisconnect),
    },
    updates: {
      get: invoker("updateGet", f.updatesGet),
      onChange: listener("updateChanged", f.updatesOn),
      restart: invoker("updateRestart", f.updatesRestart),
      dismiss: () => void dismiss(),
      download: () => void download(),
      skip: () => void skip(),
      check: invoker("updateCheck", f.updatesCheck),
      onCheckRequested: listener("updateCheckRequested", f.updatesOnCheckRequested),
      checkHere: (here) => void checkHere(here),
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
