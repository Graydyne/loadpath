import type { MeshStudy, MeshStudyQuantity } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { type Three, meshStudyOf, safetyFactorStudyOf, unavailableQuantity } from "../src/gci"
import { meshIndependenceCheck } from "../src/mesh-study"

// The meshIndependence check (spec 33 §5): the criteria are judged on the fine value (G2), and
// the check only says how far the mesh could move them.

const H: Three = [1, 1.5, 2.25]

const studyOf = (
  quantities: readonly MeshStudyQuantity[],
  reason: string | null = null,
): MeshStudy => ({
  region: "part",
  direction: "coarser",
  meshes: [],
  quantities,
  excluded: [],
  reason,
  timings: { meshMs: 1, solveMs: 1 },
})

/** Peak stress converging at order 2 to 100 MPa from below, and its safety factor on 250 MPa. */
const converging = (scale: number): MeshStudyQuantity[] => {
  const stress = meshStudyOf({
    quantity: "vonMises",
    values: [100 - scale * 1, 100 - scale * 2.25, 100 - scale * 5.0625],
    h: H,
  })
  return [stress, safetyFactorStudyOf(stress, 250)]
}

describe("the meshIndependence check", () => {
  it("passes a band that keeps the target out, with the GCI in percent as its value", () => {
    const check = meshIndependenceCheck(studyOf(converging(0.5)), 2)
    expect(check.status).toBe("pass")
    expect(check.value).toBeGreaterThan(0)
    expect(check.message).toMatch(/^Safety factor 2\.5\d, within /)
  })

  it("warns when the target is within the band: the verdict could change on a finer mesh", () => {
    const quantities = converging(4)
    const sf = quantities[1]
    if (sf?.status !== "band") throw new Error("expected a band")
    const target = (sf.interval[0] + sf.interval[1]) / 2
    const check = meshIndependenceCheck(studyOf(quantities), target)
    expect(check.status).toBe("warn")
    expect(check.message).toContain("is within the mesh error band")
    expect(check.message).toContain("finer meshes")
  })

  it("fails when a quantity diverges", () => {
    const diverging = meshStudyOf({ quantity: "vonMises", values: [172, 141, 118], h: H })
    expect(diverging.status).toBe("diverging")
    expect(meshIndependenceCheck(studyOf([diverging]), null).status).toBe("fail")
  })

  it("warns with the reason, said once, when no study could be made", () => {
    const reason = "A finer mesh study needs about 86,432 elements."
    const quantities = [
      unavailableQuantity("vonMises", reason),
      unavailableQuantity("displacement", reason),
    ]
    const check = meshIndependenceCheck(studyOf(quantities, reason), 2)
    expect(check.status).toBe("warn")
    expect(check.message).toBe(reason)
    expect(check.value).toBeUndefined()
  })
})
