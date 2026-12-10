import { notify } from "@/lib/toast"
import { create } from "zustand"
import type { AgentClients } from "@loadpath/contracts/desktop"
import {
  readDesktopBridge,
  type AgentClient,
  type AgentServer,
  type DesktopBridge,
  type UpdateView,
} from "../client/desktop-bridge"

/** The desktop shell's state: null bridge in a plain browser. */
interface DesktopState {
  bridge: DesktopBridge | null
  /** The app's agent server as it is now: the bootstrap's status, then every change main pushes. */
  agentServer: AgentServer | null
  /** The window fills the screen (macOS hides the traffic lights). */
  fullScreen: boolean
  /** The app's own update, as main last pushed it; null outside the desktop app. */
  update: UpdateView | null
  /** Why the last Restart did not go ahead, for the update it was pressed on (its pill's key). */
  restartRefused: { readonly key: string; readonly reason: string } | null
  /** The key of the update the person put off ("Later"): its pill hides until there is news. */
  updateDismissed: string | null
  /** The agents Loadpath can connect to, as main last read their configs; null until read. */
  agentClients: AgentClients | null
  /** The agent being connected or disconnected now. */
  agentBusy: AgentClient | null
  /** What the last Connect or Disconnect did, in main's words. */
  agentSaid: { readonly client: AgentClient; readonly ok: boolean; readonly said: string } | null
}

export const useDesktop = create<DesktopState>(() => ({
  bridge: null,
  agentServer: null,
  agentClients: null,
  agentBusy: null,
  agentSaid: null,
  fullScreen: false,
  update: null,
  restartRefused: null,
  updateDismissed: null,
}))

const applyUpdate = (update: UpdateView | null) => {
  if (update !== null) useDesktop.setState({ update })
}

/** Restart to install the update; main asks about unsaved tabs and says why when it will not. */
export function restartToUpdate(key: string): Promise<void> {
  const bridge = useDesktop.getState().bridge
  if (bridge === null) return Promise.resolve()
  useDesktop.setState({ restartRefused: null })
  return bridge.updates.restart().then((answer) => {
    if (answer?.state === "refused")
      useDesktop.setState({ restartRefused: { key, reason: answer.reason } })
  })
}

/** Put the update off until there is something new to say; answers an agent's request. */
export function dismissUpdate(key: string): void {
  useDesktop.setState({ updateDismissed: key, restartRefused: null })
  useDesktop.getState().bridge?.updates.dismiss()
}

/** Install (or Retry): download the update on offer; main pushes the progress. */
export function installUpdate(): void {
  useDesktop.getState().bridge?.updates.download()
}

/** Skip this version: it is not offered again, a newer one is. */
export function skipUpdate(): void {
  useDesktop.getState().bridge?.updates.skip()
}

const applyFullScreen = (fullScreen: boolean | null) => {
  if (fullScreen !== null) useDesktop.setState({ fullScreen })
}

const applyAgentServer = (agentServer: AgentServer | null) => {
  if (agentServer !== null) useDesktop.setState({ agentServer })
}

/** Reconnect Agents: rewrite the token file and restart the agent server on its port. */
export function reconnectAgents(): Promise<void> {
  const bridge = useDesktop.getState().bridge
  return bridge === null ? Promise.resolve() : bridge.agents.reconnect().then(applyAgentServer)
}

/** Read the agents' configs again (the dialog opens, or the person installed one meanwhile). */
export function loadAgentClients(): Promise<void> {
  const bridge = useDesktop.getState().bridge
  if (bridge === null) return Promise.resolve()
  return bridge.agents.clients().then((agentClients) => {
    if (agentClients !== null) useDesktop.setState({ agentClients })
  })
}

/** Connect or Disconnect one agent; the dialog says what happened. */
export function setAgentConnected(client: AgentClient, connect: boolean): Promise<void> {
  const bridge = useDesktop.getState().bridge
  if (bridge === null) return Promise.resolve()
  useDesktop.setState({ agentBusy: client, agentSaid: null })
  const call = connect ? bridge.agents.connect(client) : bridge.agents.disconnect(client)
  return call.then((answer) => {
    const { agentClients } = useDesktop.getState()
    useDesktop.setState({
      agentBusy: null,
      agentSaid:
        answer === null
          ? { client, ok: false, said: "Loadpath could not change the agent's settings." }
          : { client, ok: answer.ok, said: answer.said },
      ...(answer === null
        ? {}
        : { agentClients: { clients: answer.clients, repaired: agentClients?.repaired ?? [] } }),
    })
  })
}

/** Read the preload bridge once and follow the agent server, full screen and the update. */
export function initDesktop(): DesktopBridge | null {
  const bridge = readDesktopBridge()
  useDesktop.setState({ bridge, agentServer: bridge?.agentServer ?? null })
  if (bridge !== null) {
    bridge.agents.onChange(applyAgentServer)
    bridge.fullScreen.onChange(applyFullScreen)
    void bridge.fullScreen.get().then(applyFullScreen)
    bridge.updates.onChange(applyUpdate)
    void bridge.updates.get().then(applyUpdate)
    // Entries the app repaired at launch are the person's files: say what changed in them.
    void loadAgentClients().then(() => {
      for (const line of useDesktop.getState().agentClients?.repaired ?? [])
        notify({ message: line })
    })
  }
  return bridge
}
