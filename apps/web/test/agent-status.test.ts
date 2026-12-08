import { describe, expect, it } from "vitest"
import { AGENT_STATES, agentStatus } from "../src/lib/agent-status"

// The title bar names the external agents and what they are doing, in words.
const base = {
  connected: [],
  recent: null,
  paused: false,
  working: false,
  offer: "connect",
} as const

describe("agentStatus", () => {
  it("offers to connect an agent when none is around", () => {
    expect(agentStatus(base)).toEqual({ kind: "offer", offer: "connect" })
  })
  it("names one agent and says what it is doing", () => {
    expect(agentStatus({ ...base, connected: ["Claude Code"] })).toEqual({
      kind: "agents",
      who: "Claude Code",
      state: "idle",
      working: false,
    })
    expect(agentStatus({ ...base, connected: ["Claude Code"], working: true }).kind).toBe("agents")
  })
  it("counts two agents instead of naming only the first", () => {
    expect(agentStatus({ ...base, connected: ["Claude Code", "Codex"], working: true })).toEqual({
      kind: "agents",
      who: "2 agents",
      state: "working",
      working: true,
    })
  })
  it("says paused even with nobody connected, and never working while paused", () => {
    expect(agentStatus({ ...base, paused: true, working: true })).toEqual({
      kind: "agents",
      who: "Agents",
      state: "paused",
      working: false,
    })
  })
  it("remembers the agent that last made a change after it disconnects", () => {
    expect(agentStatus({ ...base, recent: "Claude Code" })).toMatchObject({
      who: "Claude Code",
      state: "idle",
    })
  })
  it("says the state in one of a fixed set of words, so the title bar can keep its width", () => {
    expect(AGENT_STATES).toEqual(["working", "paused", "idle"])
  })
})
