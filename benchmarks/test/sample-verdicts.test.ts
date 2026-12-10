import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { loadFrozen, thisPlatform, viewFor } from "../src/frozen.ts"
import { type SamplePin, judgeSample, loadSamplePins, runSample } from "../src/samples.ts"

/*
 * The shipped samples' verdicts stay where they are pinned (benchmarks/sample-verdicts.json).
 * The closed-form benchmarks all passed while the L-bracket's safety factor went from 5.41 to
 * 4.73, because none of them reads a sample's verdict; this does, on every `bun run test`.
 */

const loaded = loadSamplePins()
if (Result.isFailure(loaded)) throw new Error(loaded.failure)
const { tolerance, samples } = loaded.success
const TOLERANCE = tolerance.relative

describe("judging a sample against its pin", () => {
  // The L-bracket as pinned before the material library moved Al 6061-T6 to its MMPDS minimum.
  const before: SamplePin = {
    sample: "l-bracket",
    why: "The pin before the material library moved to the MMPDS minimum.",
    setup: [],
    outcome: "holds",
    safetyFactor: 5.4138,
    vonMises: 50.981,
    meshes: ["auto"],
  }

  it("passes the same verdict", () => {
    expect(
      judgeSample(before, { outcome: "holds", safetyFactor: 5.4138, vonMises: 50.981 }, TOLERANCE),
    ).toEqual([])
  })

  it("names the yield strength when the safety factor moved and the stress did not", () => {
    const reasons = judgeSample(
      before,
      { outcome: "holds", safetyFactor: 4.7335, vonMises: 50.981 },
      TOLERANCE,
    )
    expect(reasons).toEqual([
      "safety factor 4.7335, pinned 5.4138 (-12.6 %) with the stress unchanged: the yield strength went from 276.0 to 241.3 MPa",
    ])
  })

  it("names the stress when the stress moved", () => {
    const reasons = judgeSample(
      before,
      { outcome: "holds", safetyFactor: 4.92, vonMises: 56.1 },
      TOLERANCE,
    )
    expect(reasons).toEqual([
      "peak von Mises 56.100 MPa, pinned 50.981 MPa (+10.0 %)",
      "safety factor 4.9200, pinned 5.4138 (-9.1 %)",
    ])
  })

  it.each([
    [0.9, 0],
    [1.1, 2],
  ])("at %f of the tolerance off its pin, gives %i reasons", (share, count) => {
    const f = 1 + TOLERANCE * share
    const got = { outcome: "holds" as const, safetyFactor: 5.4138 * f, vonMises: 50.981 / f }
    expect(judgeSample(before, got, TOLERANCE)).toHaveLength(count)
  })

  it("fails a changed outcome or a missing safety factor", () => {
    expect(
      judgeSample(
        before,
        { outcome: "unchecked", safetyFactor: null, vonMises: 50.981 },
        TOLERANCE,
      ),
    ).toEqual(['the verdict is "unchecked", pinned "holds"', "no safety factor, pinned 5.4138"])
  })
})

const frozen = loadFrozen()
if (Result.isFailure(frozen)) throw new Error(frozen.failure)

describe.each(samples.map((pin) => [pin.sample, pin] as const))("the %s sample", (_, pin) => {
  it("solves to its pinned verdict, and its frozen values on this platform, on the default mesh", async () => {
    const result = await runSample(pin, TOLERANCE, viewFor(frozen.success, thisPlatform()))
    expect(result.reasons).toEqual([])
  })
})
