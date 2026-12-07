import { type ProbeResult, decodeCommandValue } from "@loadpath/contracts"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { formatProbe } from "../src/index.ts"

const reason =
  "Inside the excluded singular region at the edge of hole1 on the top of the base: the stress there kept growing when the mesh was refined, so it is not a real value."

const point = {
  at: [15, 21.75, 5],
  method: "interpolated",
  region: "the edge of hole1 on the top of the base",
  vonMises: 120.7,
  displacement: [0, 0, 0],
  displacementMagnitude: 0,
  principal: [171.5, 69.3, 38.4],
  safetyFactor: 2.29,
  error: 0.214,
  units: { length: "mm", stress: "MPa" },
} as const

const region = {
  faces: ["f11"],
  nodes: 762,
  vonMises: { min: 1, max: 114, mean: 20, maxAt: [44, 21.9, 5] },
  displacementMagnitude: { min: 0, max: 0, mean: 0, maxAt: [48, 25, 0] },
  safetyFactor: { min: 2.41, max: 300, mean: 40, minAt: [44, 21.9, 5] },
  error: { min: 0.01, max: 0.3, mean: 0.05, maxAt: [44, 21.9, 5] },
  excludedNodes: 762,
  note: "Mean is the plain average over the face nodes (not area-weighted).",
  units: { length: "mm", stress: "MPa" },
} as const

/** Fixtures pass through the same decoder a client uses, so they are real probe results. */
const probe = (value: unknown): ProbeResult => {
  const decoded = decodeCommandValue("results.probe", value)
  if (Result.isFailure(decoded)) throw new Error(decoded.failure.message)
  return decoded.success
}

describe("probe text inside an excluded singular region", () => {
  it("flags the safety factor of an untrusted point, not only its stress, and says why", () => {
    const text = formatProbe(probe({ ...point, trusted: false, untrustedReason: reason }))
    const sf = text.split("\n").find((l) => l.includes("safety factor"))
    expect(sf).toContain("NOT TRUSTED")
    expect(text).toContain(reason)
  })

  it("flags face statistics computed only from excluded nodes, and says why", () => {
    const text = formatProbe(probe({ ...region, trusted: false, untrustedReason: reason }))
    expect(text.split("\n")[0]).toContain("NOT TRUSTED")
    expect(text).toContain(reason)
    expect(text).not.toContain("are left out of the stress values")
  })

  it("prints a trusted point without any warning", () => {
    const text = formatProbe(probe({ ...point, trusted: true }))
    expect(text).not.toContain("NOT TRUSTED")
  })
})

describe("probe text for the error estimate", () => {
  it("words the error as a ratio to the part's mean stress, never as a percentage", () => {
    for (const value of [
      { ...point, trusted: true },
      { ...region, trusted: true, excludedNodes: 0 },
    ]) {
      const text = formatProbe(probe(value))
      expect(text).toMatch(/error indicator (max )?0\.(21|3)/)
      expect(text).toContain("relative to the part's mean stress")
      expect(text).not.toMatch(/error[^\n]*%/)
    }
  })
})
