import { plural } from "@loadpath/contracts"

/** What the agents are doing: one of a fixed set of words, so the title bar reserves the widest. */
export const AGENT_STATES = ["working", "paused", "idle"] as const
export type AgentState = (typeof AGENT_STATES)[number]

/** What the title bar says about the external agents (Loadpath has none of its own). */
export type AgentStatus =
  | {
      readonly kind: "offer"
      /**
       * Nobody is around: connect one, say the app's agent server could not open, or watch the
       * sample replay.
       */
      readonly offer: "connect" | "unavailable" | "demo"
    }
  | {
      readonly kind: "agents"
      /** The agent's name, "2 agents" or "Agents". */
      readonly who: string
      readonly state: AgentState
      readonly working: boolean
    }

export function agentStatus(i: {
  /** Names of the agents on live connections. */
  readonly connected: readonly string[]
  /** The agent behind the newest agent change or cursor, if any. */
  readonly recent: string | null
  readonly paused: boolean
  readonly working: boolean
  /** What to offer when there is no agent. */
  readonly offer: "connect" | "unavailable" | "demo"
}): AgentStatus {
  const names = [...new Set(i.connected)]
  const who =
    names.length > 1
      ? plural(names.length, { one: "agent", other: "agents" })
      : (names[0] ?? i.recent ?? (i.paused ? "Agents" : null))
  if (who === null) return { kind: "offer", offer: i.offer }
  const working = i.working && !i.paused
  return {
    kind: "agents",
    who,
    state: i.paused ? "paused" : working ? "working" : "idle",
    working,
  }
}
