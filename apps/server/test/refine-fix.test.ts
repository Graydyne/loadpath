import { describe, expect, it } from "vitest"
import { convergenceCheck } from "../src/pipeline/summary.ts"
import { example, newSession, ok } from "./helpers.ts"

const unconvergedAt = (at: readonly [number, number, number]) =>
  convergenceCheck({
    reported: {
      at,
      region: "the corner",
      localSize: 2,
      quantity: "safetyFactor",
      before: 2,
      after: 2.01,
      refined: true,
    },
    unconverged: [{ at, region: "the corner", localSize: 2, growthPct: 30 }],
    hotSpots: 1,
    largestError: null,
    averaging: null,
  }).fix

describe("the suggested mesh.refine for a hot spot", () => {
  // Hot spots sit on the skin, often on an edge or a corner where faces tie for nearest. The
  // suggestion is sent as is by agents, so it must apply wherever the spot is.
  it("applies at a corner of the part, where three faces tie for nearest", async () => {
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
    for (const at of [
      [0, 0, 0],
      [60, 40, 0],
      [30, 0, 0],
    ] as const) {
      const fix = unconvergedAt(at)
      expect(fix).toMatchObject({ cmd: "mesh.refine", around: { center: at } })
      await ok(session, fix)
    }
  }, 60_000)
})
