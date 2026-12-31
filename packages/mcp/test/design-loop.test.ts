import { copyFileSync } from "node:fs"
import { join } from "node:path"
import { DesignStateSchema } from "@loadpath/contracts"
import { Schema } from "effect"
import { afterEach, describe, expect, it } from "vitest"
import { type Harness, connect } from "./harness.ts"

/*
 * The design loop at the MCP boundary, with only the tools an agent already has: the goal goes in
 * through study_apply, each re-export through study_run {reimport: true}, whose reply says where
 * the version stands, and study_snapshot reads the whole list.
 */

const REMATCH = join(import.meta.dirname, "..", "..", "..", "examples", "rematch")
const plate = (name: string) => join(REMATCH, `plate-with-hole--${name}.step`)

const SETUP = [
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "support.add", kind: "fixed", target: "face.-X" },
  { cmd: "load.add", kind: "force", target: "face.+X", value: "20 kN", direction: "+X" },
  { cmd: "mesh.set", size: "5 mm" },
  { cmd: "study.set", targetSafetyFactor: 2 },
  { cmd: "study.goal", goal: { minimise: "mass" } },
]

// Each reply's own safety factor: another platform's mesh moves its last digit.
const factorOf = (reply: string | undefined) =>
  /safety factor (\d+\.\d+) against a target of 2/.exec(reply ?? "")?.[1]

let h: Harness | null = null
afterEach(async () => {
  await h?.close()
  h = null
})

const designOf = (structured: unknown) =>
  Schema.decodeUnknownSync(Schema.Struct({ design: DesignStateSchema }))(structured).design

describe("the design loop over MCP", () => {
  it("sets a goal, ranks re-exported versions and reads the list", async () => {
    h = await connect()
    const part = join(h.workDir, "plate.step")
    copyFileSync(plate("thicker"), part)
    expect((await h.call("geometry_import", { path: part })).isError).toBe(false)
    const applied = await h.call("study_apply", { commands: SETUP })
    expect(applied.isError, applied.text).toBe(false)
    expect(applied.text).toContain("Set the goal: minimise mass")

    const replies: string[] = []
    for (const version of ["thicker", "same", "twin-holes"]) {
      copyFileSync(plate(version), part)
      const run = await h.call("study_run", { reimport: true })
      expect(run.isError, run.text).toBe(false)
      replies.push(run.text)
    }
    expect(replies[0]).toContain(
      `Candidate 1: 320 g, safety factor ${factorOf(replies[0])} (target ≥ 2). Best so far.`,
    )
    expect(replies[1]).toContain(
      "Candidate 2 would be lighter (267 g) but misses the safety factor target",
    )
    expect(replies[2]).toContain(
      `Candidate 3: 263 g, safety factor ${factorOf(replies[2])} (target ≥ 2). New best`,
    )

    // The JSON reply carries the same line.
    const summary = await h.call("results_summary", { format: "json" })
    expect(JSON.stringify(summary.structured)).toContain("Candidate 3: 263 g")

    const snapshot = await h.call("study_snapshot", { format: "json" })
    const design = designOf(snapshot.structured)
    expect(design.best).toBe(3)
    expect(design.candidates.map((c) => [c.n, c.eligible])).toEqual([
      [1, true],
      [2, false],
      [3, true],
    ])

    const listed = await h.call("study_snapshot")
    expect(listed.text).toContain("Goal: Minimise mass, keeping the safety factor at least 2.")
    expect(listed.text).toMatch(/ {2}3 {2}plate\.step {2}263 g, .* {2}BEST/)
    expect(listed.text).toMatch(/Best: Candidate 3 is plate\.step as exported for the run at /)
  })
})
