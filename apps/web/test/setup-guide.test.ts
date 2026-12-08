import { describe, expect, it } from "vitest"
import type { Author, CommandJson } from "@loadpath/contracts"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { createElement } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import { SetupGuide, setupProgress } from "../src/components/inspector/SetupGuide"

const you: Author = { kind: "human", name: "You" }

async function studyAfter(cmds: readonly CommandJson[]) {
  const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
  for (const cmd of cmds) expect((await c.execute(cmd, you)).ok).toBe(true)
  const r = await c.snapshot()
  if (!r.ok) throw new Error(r.error.message)
  return r.snapshot
}

const IMPORT: CommandJson = { cmd: "geometry.import", path: "l-bracket.step" }

// The guide said "1 step left" with every step ticked when the fixtures left the part free to
// move: blocking problems other than the missing setup steps had no row.
describe("setupProgress", () => {
  it("counts the three missing setup steps on a fresh part", async () => {
    const p = setupProgress(await studyAfter([IMPORT]))
    expect(p.left).toBe(3)
    expect(p.problems).toEqual([])
  })

  it("lists a blocking problem that is not a setup step, and counts it", async () => {
    const p = setupProgress(
      await studyAfter([
        IMPORT,
        { cmd: "material.assign", material: "al-6061-t6" },
        { cmd: "support.add", kind: "sliding", target: "face.-X" },
        { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
      ]),
    )
    expect(p.problems.map((x) => x.code)).toEqual(["UnderConstrained"])
    expect(p.left).toBe(1)
  })
})

// "Set up the study: 3 steps left" sat over four open rings: Targets is optional, but said so
// only in a tooltip, so a person counted four steps and could not tell which one did not count.
describe("SetupGuide", () => {
  it("says on the row itself that targets are optional", async () => {
    const page = renderToStaticMarkup(
      createElement(SetupGuide, { snap: await studyAfter([IMPORT]) }),
    )
    expect(page).toContain("3 steps left")
    expect(page).toContain("Targets, optional")
  })
})
