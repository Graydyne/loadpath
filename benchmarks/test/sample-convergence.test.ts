import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { loadSamplePins, sweepLine, sweepReasons, sweepSample } from "../src/samples.ts"

/*
 * A verdict the app trusts must not depend on the mesh. Before the fixed-distance exclusion, the
 * L-bracket gave safety factors 4.90, 4.73, 3.78 and 3.40 on the coarse, auto and fine presets and
 * at 0.7 mm, each run passing its own convergence check: the trusted peak sat on the edge of an
 * exclusion zone 1.5 elements wide and walked into the singular bolt-hole edges as the mesh got
 * finer. Auto to fine alone moved it 20 %, so those two meshes and coarse run on every
 * `bun run test`; `bun run bench` sweeps every sample at every mesh in sample-verdicts.json.
 */

const loaded = loadSamplePins()
if (Result.isFailure(loaded)) throw new Error(loaded.failure)
const bracket = loaded.success.samples.find((p) => p.sample === "l-bracket")
if (bracket === undefined) throw new Error("the L-bracket has no pin")

describe("the L-bracket at the coarse, auto and fine presets", () => {
  it("reports one safety factor within the band, or says it is not trusted", async () => {
    const swept = await sweepSample(bracket, ["coarse", "auto", "fine"])
    if (Result.isFailure(swept)) throw new Error(swept.failure)
    const lines = swept.success.map((r) => sweepLine("l-bracket", r)).join("\n")
    expect(sweepReasons(swept.success), lines).toEqual([])
  })
})
