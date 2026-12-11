import { notify } from "@/lib/toast"
import { type CheckStatus, checkNotice } from "@/lib/update-check"
import { type UpdateAction, updatePill } from "@/lib/update-pill"
import type { CheckAnswer } from "@loadpath/contracts"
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
  /** The person's Check for Updates (Settings, the palette, the menu while Settings is open). */
  updateCheck: CheckStatus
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
  updateCheck: { state: "idle" },
}))

const applyUpdate = (update: UpdateView | null) => {
  if (update !== null) useDesktop.setState({ update })
}

/** Restart to install the update; main asks about unsaved tabs and says why when it will not. */
function restartToUpdate(key: string): Promise<void> {
  const bridge = useDesktop.getState().bridge
  if (bridge === null) return Promise.resolve()
  useDesktop.setState({ restartRefused: null })
  return bridge.updates.restart().then((answer) => {
    if (answer?.state === "refused")
      useDesktop.setState({ restartRefused: { key, reason: answer.reason } })
  })
}

/** Put the update off until there is something new to say; answers an agent's request. */
function dismissUpdate(key: string): void {
  useDesktop.setState({ updateDismissed: key, restartRefused: null })
  useDesktop.getState().bridge?.updates.dismiss()
}

/** Install (or Retry): download the update on offer; main pushes the progress. */
function installUpdate(): void {
  useDesktop.getState().bridge?.updates.download()
}

/** Skip this version: it is not offered again, a newer one is. */
function skipUpdate(): void {
  useDesktop.getState().bridge?.updates.skip()
}

/** The person's check running now, which a second press joins. */
let checking: Promise<CheckAnswer | null> | null = null

/**
 * Check for Updates: check now and keep the answer for where the person asked. A press while a
 * check runs gets the same answer. An update found brings back the title bar's button even if it
 * was put off: the person asked.
 */
export function checkForUpdates(): Promise<CheckAnswer | null> {
  const bridge = useDesktop.getState().bridge
  if (bridge === null) return Promise.resolve(null)
  checking ??= (async () => {
    useDesktop.setState({ updateCheck: { state: "checking" } })
    const answer = (await bridge.updates.check()) ?? { state: "failed", error: CHECK_REFUSED }
    useDesktop.setState({
      updateCheck: { state: "answered", answer },
      ...(answer.state === "available" ? { updateDismissed: null } : {}),
    })
    return answer
  })().finally(() => {
    checking = null
  })
  return checking
}

const CHECK_REFUSED = "Loadpath could not check for updates. Try again."

/** Settings closed: its row starts over next time. */
export function forgetUpdateCheck(): void {
  if (useDesktop.getState().updateCheck.state === "answered")
    useDesktop.setState({ updateCheck: { state: "idle" } })
}

/** The palette's Check for Updates: the answer as a notice, with at most one action. */
export async function checkForUpdatesNotice(): Promise<void> {
  const answer = await checkForUpdates()
  if (answer === null) return
  const notice = checkNotice(answer, useDesktop.getState().update)
  const action = notice.action
  notify({
    tone: notice.tone,
    message: notice.message,
    ...(action === null
      ? {}
      : {
          action: {
            label: action.label,
            onClick: () =>
              action.kind === "download"
                ? void window.open(action.url, "_blank", "noreferrer")
                : actOnUpdate(action.action),
          },
        }),
  })
  forgetUpdateCheck()
}

/** The title bar button's own actions, wherever one is offered (the button, Settings, a notice). */
export function actOnUpdate(action: UpdateAction): void {
  const pill = updatePill(useDesktop.getState().update, null)
  switch (action) {
    case "install":
      return installUpdate()
    case "restart":
      return pill === null ? undefined : void restartToUpdate(pill.key)
    case "skip":
      return skipUpdate()
    case "later":
      return pill === null ? undefined : dismissUpdate(pill.key)
  }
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
    bridge.updates.onCheckRequested(() => void checkForUpdates())
    // Entries the app repaired at launch are the person's files: say what changed in them.
    void loadAgentClients().then(() => {
      for (const line of useDesktop.getState().agentClients?.repaired ?? [])
        notify({ message: line })
    })
  }
  return bridge
}
