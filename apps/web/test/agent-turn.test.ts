import { describe, expect, it } from "vitest"
import type { Author } from "@loadpath/contracts"
import { agentTurnAfter, AGENT_BUSY_MS, agentWorkingNow, isAgentJob } from "../src/lib/agent-turn"
import type { StudySnapshot } from "../src/protocol"

// The live demo: a sparkle on every row the agent ever touched, forever. The agent marker shows
// only on rows changed in the agent's current turn; a person's change ends the turn.
const claude: Author = { kind: "agent", name: "Claude" }
const you: Author = { kind: "human", name: "You" }

const snap = (o: {
  history?: { id: string; author: Author }[]
  items?: { id: string; label: string }[]
  material?: string | null
}) =>
  ({
    history: (o.history ?? []).map((h) => ({
      ...h,
      at: "",
      change: "",
      sentence: "",
      cmd: { cmd: "study.set" },
    })),
    items: o.items ?? [],
    selections: [],
    material: o.material === undefined || o.material === null ? null : { name: o.material },
    geometry: { status: "loaded" },
  }) as unknown as StudySnapshot

describe("agentTurnAfter", () => {
  const before = snap({ items: [{ id: "support-1", label: "Fixed-1" }] })

  it("marks the rows an agent's change touched", () => {
    const after = snap({
      history: [{ id: "h-1", author: claude }],
      items: [
        { id: "support-1", label: "Fixed-1" },
        { id: "load-1", label: "Force-1" },
      ],
      material: "Aluminium",
    })
    expect([...agentTurnAfter(new Set(), before, after)].toSorted()).toEqual(["load-1", "part"])
  })

  it("keeps the turn across the agent's next changes, and ends it on a person's", () => {
    const one = snap({
      history: [{ id: "h-1", author: claude }],
      items: [{ id: "load-1", label: "Force-1" }],
    })
    const two = snap({
      history: [
        { id: "h-1", author: claude },
        { id: "h-2", author: claude },
      ],
      items: [
        { id: "load-1", label: "Force-1" },
        { id: "load-2", label: "Force-2" },
      ],
    })
    const turn = agentTurnAfter(agentTurnAfter(new Set(), before, one), one, two)
    expect([...turn].toSorted()).toEqual(["load-1", "load-2"])
    const mine = snap({
      history: [
        { id: "h-1", author: claude },
        { id: "h-2", author: claude },
        { id: "h-3", author: you },
      ],
      items: [{ id: "load-1", label: "Force-1 edited" }],
    })
    expect(agentTurnAfter(turn, two, mine).size).toBe(0)
  })

  it("leaves the turn alone when nothing new was recorded", () => {
    const turn = new Set(["load-1"])
    expect(agentTurnAfter(turn, before, before)).toBe(turn)
  })
})

// Coordinator review: the title bar said "Claude working" after the run had finished and nothing
// was in flight. Working means something of the agent's is happening now.
describe("agentWorkingNow", () => {
  const idle = { sinceLastMs: 10_000, playing: false, agentJob: false }
  it("is idle once the agent's last command has landed and nothing of its runs", () => {
    expect(agentWorkingNow(idle)).toBe(false)
  })
  it("is working just after a command, while a batch plays, and while its run goes", () => {
    expect(agentWorkingNow({ ...idle, sinceLastMs: AGENT_BUSY_MS - 1 })).toBe(true)
    expect(agentWorkingNow({ ...idle, playing: true })).toBe(true)
    expect(agentWorkingNow({ ...idle, agentJob: true })).toBe(true)
  })
  it("counts a run as the agent's when its run events name an agent, whenever it last acted", () => {
    const run = { state: "running", by: { kind: "agent", name: "Claude" } } as const
    expect(isAgentJob(run)).toBe(true)
    expect(isAgentJob({ ...run, by: { kind: "human", name: "Maya" } })).toBe(false)
    expect(isAgentJob({ state: "done" })).toBe(false)
  })
})
