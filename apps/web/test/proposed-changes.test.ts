import type { Author, CommandJson } from "@loadpath/contracts"
import { describe, expect, it, onTestFinished } from "vitest"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { proposedChanges } from "../src/lib/proposal"

const YOU: Author = { kind: "human", name: "You" }
const CLAUDE: Author = { kind: "agent", name: "Claude" }

type Setup = Extract<CommandJson, { cmd: "study.apply" }>["commands"]

/** The list a person approves, for `commands` proposed on the bracket set up with `before`. */
async function listed(before: readonly CommandJson[], commands: Setup) {
  const client = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
  onTestFinished(() => client.close())
  await client.execute({ cmd: "geometry.import", path: "l-bracket.step" }, YOU)
  for (const c of before) await client.execute(c, YOU)
  const r = await client.execute({ cmd: "study.apply", commands, propose: true }, CLAUDE)
  if (!r.ok) throw new Error(r.error.message)
  const after = await client.snapshot()
  if (!after.ok || after.snapshot.proposal === null) throw new Error("no proposal")
  const out = proposedChanges(after.snapshot.proposal, after.snapshot)
  console.log(JSON.stringify(out, null, 1))
  return out
}

const FORCE = {
  cmd: "load.add",
  kind: "force",
  target: "hole3",
  value: "500 N",
  direction: "-Z",
} as const

// "Claude proposes 9 changes" stood over 8 marked lines: a mesh size is in no line of the setup in
// words, so the ninth was not said at all. Neither was an item the proposal removes.
describe("the changes a person approves", () => {
  it("lists one line for each command, a mesh size too, apart from what stays", async () => {
    const { changes, rest } = await listed(
      [{ cmd: "material.assign", material: "al-6061-t6" }],
      [
        { cmd: "support.add", kind: "fixed", target: "hole1" },
        FORCE,
        { cmd: "mesh.set", size: "2 mm" },
      ],
    )
    expect(changes).toHaveLength(3)
    expect(changes[1]?.sentence).toMatch(/^Loaded by a 500 N force/)
    expect(changes[1]?.faces.length).toBeGreaterThan(0)
    expect(changes[2]?.sentence).toMatch(/2 mm\.$/)
    expect(changes[2]?.faces).toEqual([])
    expect(rest.some((s) => s.startsWith("Material: "))).toBe(true)
  })

  it("says an item it removes, and where it was", async () => {
    const { changes } = await listed([FORCE], [{ cmd: "item.remove", id: "load-1" }])
    expect(changes).toHaveLength(1)
    expect(changes[0]?.sentence).toMatch(/Force-1|500 N/)
    expect(changes[0]?.faces.length).toBeGreaterThan(0)
  })

  it("says both of two changes to one value", async () => {
    const { changes } = await listed(
      [],
      [
        { cmd: "material.assign", material: "al-6061-t6" },
        { cmd: "material.assign", material: "pla" },
      ],
    )
    expect(changes).toHaveLength(2)
    expect(changes[0]?.sentence).toContain("6061")
    expect(changes[1]?.sentence).toContain("PLA")
  })
})
