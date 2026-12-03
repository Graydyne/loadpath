import { create } from "zustand"
import {
  decodeAgentAccess,
  readDesktopBridge,
  type AgentAccess,
  type DesktopBridge,
} from "../client/desktop-bridge"

/** The desktop shell's state: null bridge in a plain browser. */
interface DesktopState {
  bridge: DesktopBridge | null
  agentAccess: AgentAccess | null
  /** The window fills the screen (macOS hides the traffic lights). */
  fullScreen: boolean
}

export const useDesktop = create<DesktopState>(() => ({
  bridge: null,
  agentAccess: null,
  fullScreen: false,
}))

const applyFullScreen = (raw: unknown) => {
  if (typeof raw === "boolean") useDesktop.setState({ fullScreen: raw })
}

const apply = (raw: unknown) => {
  const status = decodeAgentAccess(raw)
  if (status !== null) useDesktop.setState({ agentAccess: status })
}

/** Read the preload bridge once and follow the agent listener's status. */
export function initDesktop(): DesktopBridge | null {
  const bridge = readDesktopBridge()
  useDesktop.setState({ bridge })
  if (bridge !== null) {
    bridge.agentAccess.onChange(apply)
    void bridge.agentAccess.get().then(apply)
    bridge.fullScreen.onChange(applyFullScreen)
    void bridge.fullScreen.get().then(applyFullScreen)
  }
  return bridge
}

export async function setAgentAccess(enabled: boolean) {
  const bridge = useDesktop.getState().bridge
  if (bridge !== null) apply(await bridge.agentAccess.set(enabled))
}

export async function setAgentsPaused(paused: boolean) {
  const bridge = useDesktop.getState().bridge
  if (bridge !== null) apply(await bridge.agentAccess.setPaused(paused))
}
