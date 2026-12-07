import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { loadCases } from "../src/cases.ts"
import { errorProbeReasons } from "../src/suite.ts"

/*
 * A case with an error probe passes only when the error estimate at its point falls with every
 * finer mesh (W1-error's benchmark on plate-hole-kt).
 */

const probe = { quantity: "Error at the hole", at: [0, 10, 0] as const }

describe("the error probe benchmark", () => {
  it("passes when the estimate falls with every finer mesh", () => {
    const runs = [
      { meshSize: "2.5 mm", errorProbe: 0.0011 },
      { meshSize: "1.25 mm", errorProbe: 0.00055 },
    ]
    expect(errorProbeReasons(probe, runs)).toEqual([])
  })

  it("fails, naming both meshes, when the estimate does not fall", () => {
    const runs = [
      { meshSize: "2.5 mm", errorProbe: 0.0011 },
      { meshSize: "1.25 mm", errorProbe: 0.0012 },
    ]
    const [reason] = errorProbeReasons(probe, runs)
    expect(reason).toContain("did not fall")
    expect(reason).toContain("2.5 mm")
    expect(reason).toContain("1.25 mm")
  })

  it("fails when a mesh has no estimate, instead of passing on a missing number", () => {
    const runs = [
      { meshSize: "2.5 mm", errorProbe: 0.0011 },
      { meshSize: "1.25 mm", errorProbe: null },
    ]
    expect(errorProbeReasons(probe, runs)).toHaveLength(1)
  })

  it("is set on plate-hole-kt, at the hole edge", () => {
    const cases = loadCases()
    if (Result.isFailure(cases)) throw new Error(cases.failure)
    const plate = cases.success.find((c) => c.id === "plate-hole-kt")
    expect(plate?.status === "supported" ? plate.errorProbe?.at : null).toEqual([0, 10, 0])
  })

  it("checks the whole-part peak on plate-hole-kt-peak, the same plate without the hole refinement", () => {
    const cases = loadCases()
    if (Result.isFailure(cases)) throw new Error(cases.failure)
    const plate = cases.success.find((c) => c.id === "plate-hole-kt-peak")
    if (plate?.status !== "supported") throw new Error("plate-hole-kt-peak is not a supported case")
    expect(plate.errorProbe?.at).toBe("peak")
    expect(plate.meshSizes).toEqual(["2.5 mm", "1.25 mm"])
    expect(plate.script.some((s) => s.command.cmd === "mesh.refine")).toBe(false)
  })
})
