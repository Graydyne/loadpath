import { type FaceId, FaceIdSchema } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { type SpotAssessment, distinctSingular } from "../src/pipeline/singularity.ts"

/*
 * The L-bracket listed "the edge of hole1 on the top of the base" and "the top of the base, next
 * to hole1" with the same numbers: the trusted-peak spot fell within a few element sizes of the
 * hole's supported edge, outside its exclusion distance, took the same feature as its cause, and
 * proved singular too. One feature, one peak: one singularity.
 */

const hole = FaceIdSchema.make("f7")
const spot = (
  at: readonly [number, number, number],
  before: number,
  after: number,
  face: FaceId,
): SpotAssessment => ({
  spot: { at, vonMises: before, localSize: 1, faces: [], cause: null },
  kind: "singularity",
  before,
  after,
  growthPct: (after / before - 1) * 100,
  cause: { kind: "supportBoundary", face, support: "fixed" },
  radius: 2,
})

describe("singularities", () => {
  it("list a feature once, by its first spot", () => {
    const edge = spot([10, 0, 5], 108, 136, hole)
    const beside = spot([12.5, 0, 5], 98, 126, hole)
    expect(distinctSingular([edge, beside])).toEqual([edge])
  })

  it("list a peak once, whichever feature found it", () => {
    const a = spot([10, 0, 5], 108, 136, hole)
    const b = spot([10.4, 0, 5], 108, 136, FaceIdSchema.make("f9"))
    expect(distinctSingular([a, b])).toEqual([a])
  })

  it("keep different features with different peaks, and leave converged spots out", () => {
    const a = spot([10, 0, 5], 108, 136, hole)
    const b = spot([40, 0, 0], 106, 137, FaceIdSchema.make("f9"))
    const calm: SpotAssessment = {
      ...spot([0, 0, 0], 50, 51, hole),
      kind: "converged",
      cause: null,
    }
    expect(distinctSingular([a, b, calm])).toEqual([a, b])
  })
})
