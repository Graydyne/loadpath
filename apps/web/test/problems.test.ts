import { freeMotionWords } from "@loadpath/viewport"
import { describe, expect, it } from "vitest"
import type { Author, CommandJson, Problem } from "@loadpath/contracts"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { problemText } from "../src/lib/problems"

const you: Author = { kind: "human", name: "You" }

async function studyAfter(cmds: readonly CommandJson[]) {
  const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
  for (const cmd of cmds) expect((await c.execute(cmd, you)).ok).toBe(true)
  const r = await c.snapshot()
  if (!r.ok) throw new Error(r.error.message)
  return r.snapshot
}

const SETUP: CommandJson[] = [
  { cmd: "geometry.import", path: "l-bracket.step" },
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
]

/** No coordinates, ids or command JSON, and no word said twice in a row ("body body1"). */
function expectHuman(text: string) {
  expect(text).not.toMatch(/\(\s*-?\d/)
  expect(text).not.toMatch(/[{}]|"cmd"|support-\d|load-\d|\bbody\d/)
  expect(text).not.toMatch(/\b(\w+) \1\b/i)
}

// The setup guide showed the agent's diagnostic: "The supports on body body1 leave 3 rigid-body
// motions free: it can slide along Y and slide along Z and rotate about an axis along X through
// (20.68, 25, 15.78) mm. The solve would fail or give meaningless numbers."
describe("problemText", () => {
  it("names the support and what it lets the part do, in one short sentence", async () => {
    const snap = await studyAfter([
      ...SETUP,
      { cmd: "support.add", kind: "sliding", target: "face.-X" },
    ])
    const p = snap.problems.find((x) => x.code === "UnderConstrained")
    expect(p).toBeDefined()
    const text = problemText(p as Problem, snap)
    expectHuman(text)
    expect(text).toMatch(/^Roller\/Slider-1 lets the part (slide|turn) .*\.$/)
    // The same phrase the viewport's ghost and the setup render say ("Free to slide along …").
    expect(text).toContain(freeMotionWords(p?.motions ?? []))
  })

  it("speaks every problem in human words, never the agent's", async () => {
    const snap = await studyAfter([{ cmd: "geometry.import", path: "l-bracket.step" }])
    for (const p of snap.problems) expectHuman(problemText(p, snap))
  })

  it("says a direction taken from the part gives none, by the load's label", async () => {
    const snap = await studyAfter(SETUP)
    for (const code of ["DirectionNotPlanar", "DirectionNoAxis"] as const) {
      const items = snap.items.filter((i) => i.id === "load-1").map((i) => i.id)
      const p: Problem = { code, severity: "error", message: "", fix: "", items }
      const text = problemText(p, snap)
      expect(text).toMatch(/^Force-1 /)
      expectHuman(text)
    }
  })
})
