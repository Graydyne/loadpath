import type { Session } from "@loadpath/server"

/*
 * Pausing agents is the session's `agents.pause` command, which only a human may send: a paused
 * agent gets AgentsPaused on its next command. The agent server itself is always open (server.ts).
 */

/** Pause or resume every agent on the session, as the person at this computer. */
export const pauseAgents = (session: Session, paused: boolean, person: string) =>
  session.execute({ cmd: "agents.pause", paused }, { kind: "human", name: person })

/** Calls `listener` with whether agents are paused, now and on every change; returns unsubscribe. */
export const followPaused = (session: Session, listener: (paused: boolean) => void) => {
  listener(session.snapshot().agents.paused)
  return session.subscribe((event) => {
    if (event.type === "agents.paused") listener(event.paused)
  })
}
