import type { Workspace } from "@loadpath/server"

/*
 * Pausing agents is the session's `agents.pause` command, which only a human may send: a paused
 * agent gets AgentsPaused on its next command. The workspace pauses every tab, new ones included.
 * The agent server itself is always open (server.ts).
 */

/** Pause or resume every agent on every tab, as the person at this computer. */
export const pauseAgents = (workspace: Workspace, paused: boolean, person: string) =>
  workspace.execute({ cmd: "agents.pause", paused }, { kind: "human", name: person })

/**
 * Calls `listener` with whether agents are paused, now and on every change (once per change, though
 * each tab says so); returns unsubscribe.
 */
export const followPaused = (workspace: Workspace, listener: (paused: boolean) => void) => {
  let last = workspace.shown().snapshot().agents.paused
  listener(last)
  return workspace.subscribe((event) => {
    if (event.type !== "agents.paused" || event.paused === last) return
    last = event.paused
    listener(last)
  })
}
