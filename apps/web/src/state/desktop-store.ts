import { create } from "zustand"
import { readDesktopBridge, type AgentServer, type DesktopBridge } from "../client/desktop-bridge"

/** The desktop shell's state: null bridge in a plain browser. */
interface DesktopState {
  bridge: DesktopBridge | null
  /** The app's agent server as it is now: the bootstrap's status, then every change main pushes. */
  agentServer: AgentServer | null
  /** The window fills the screen (macOS hides the traffic lights). */
  fullScreen: boolean
}

export const useDesktop = create<DesktopState>(() => ({
  bridge: null,
  agentServer: null,
  fullScreen: false,
}))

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

/** Read the preload bridge once and follow the agent server and full screen. */
export function initDesktop(): DesktopBridge | null {
  const bridge = readDesktopBridge()
  useDesktop.setState({ bridge, agentServer: bridge?.agentServer ?? null })
  if (bridge !== null) {
    bridge.agents.onChange(applyAgentServer)
    bridge.fullScreen.onChange(applyFullScreen)
    void bridge.fullScreen.get().then(applyFullScreen)
  }
  return bridge
}
