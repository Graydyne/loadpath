import { describe, expect, it } from "vitest"
import { rowStatus } from "../src/lib/tree-status"

describe("rowStatus", () => {
  it("spins the mesh row while meshing, then checks it while the solve goes on", () => {
    expect(rowStatus("mesh", "meshing", [])).toBe("busy")
    expect(rowStatus("mesh", "solving", [])).toBe("done-unseen")
    expect(rowStatus("results", "meshing", [])).toBe("idle")
  })

  it("spins Results through solving, checking and finishing", () => {
    for (const s of ["solving", "checking-singularities", "post"] as const)
      expect(rowStatus("results", s, [])).toBe("busy")
  })

  it("keeps the check after the run until the row is looked at", () => {
    expect(rowStatus("results", null, ["results"])).toBe("done-unseen")
    expect(rowStatus("results", null, [])).toBe("idle")
  })
})
