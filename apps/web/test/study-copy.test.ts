import { describe, expect, it } from "vitest"
import type { Author, CommandJson } from "@loadpath/contracts"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { copyFileName, leftOut } from "../src/lib/study-copy"

/* The "Copy study" dialog's warning names what study.copy then leaves out, in the demo session. */

const you: Author = { kind: "human", name: "You" }
const SETUP: CommandJson[] = [
  { cmd: "geometry.import", path: "l-bracket.step" },
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "support.add", kind: "fixed", target: "hole1" },
  { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
]

describe("copying a study from the app", () => {
  it("names its file from the name", () => {
    expect(copyFileName("Bracket frequency")).toBe("bracket-frequency.loadpath.json")
    expect(copyFileName("  --  ")).toBeNull()
  })

  it("warns about the same items the copy then drops", async () => {
    const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
    for (const cmd of SETUP) expect((await c.execute(cmd, you)).ok).toBe(true)
    const before = await c.snapshot()
    if (!before.ok) throw new Error(before.error.message)
    expect(leftOut(before.snapshot, "static")).toEqual([])
    expect(leftOut(before.snapshot, "modal")).toEqual([
      "A frequency study does not use loads: Force-1 stays out of the copy.",
    ])

    const copied = await c.execute(
      { cmd: "study.copy", path: "bracket-frequency.loadpath.json", analysis: { type: "modal" } },
      you,
    )
    if (!copied.ok) throw new Error(copied.error.message)
    const value = copied.value as { readonly kept: string[]; readonly dropped: string[] }
    expect(value.kept).toEqual(["Fixed-1"])
    expect(value.dropped).toHaveLength(1)
    expect(value.dropped[0]).toMatch(/^Force-1, .+: a frequency study does not use loads\.$/)
    const after = await c.snapshot()
    if (!after.ok) throw new Error(after.error.message)
    expect(after.snapshot.name).toBe("bracket-frequency")
    expect(after.snapshot.items.map((i) => i.label)).toEqual(["Fixed-1"])
  })
})
