import { describe, expect, it } from "vitest"
import { agentStatus } from "../src/lib/agent-status"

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
      text: "Claude Code idle",
      working: false,
    })
    expect(agentStatus({ ...base, connected: ["Claude Code"], working: true }).kind).toBe("agents")
  })
  it("counts two agents instead of naming only the first", () => {
    expect(agentStatus({ ...base, connected: ["Claude Code", "Codex"], working: true })).toEqual({
      kind: "agents",
      text: "2 agents working",
      working: true,
    })
  })
  it("says paused even with nobody connected, and never working while paused", () => {
    expect(agentStatus({ ...base, paused: true, working: true })).toEqual({
      kind: "agents",
      text: "Agents paused",
      working: false,
    })
  })
  it("remembers the agent that last made a change after it disconnects", () => {
    expect(agentStatus({ ...base, recent: "Claude Code" })).toMatchObject({
      text: "Claude Code idle",
    })
  })
})
