import { describe, expect, it } from "vitest"
import type { SpotAssessment } from "../src/pipeline/singularity.ts"
import { singularityFix } from "../src/pipeline/summary.ts"
import { example, newSession, ok } from "./helpers.ts"

const spotAt = (at: readonly [number, number, number]) =>
  ({ kind: "singularity", growthPct: 40, cause: null, spot: { at } }) as unknown as SpotAssessment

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
      const fix = singularityFix(spotAt(at), 2)
      expect(fix).toBeDefined()
      await ok(session, fix)
    }
  }, 60_000)
})
