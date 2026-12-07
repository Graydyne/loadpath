import type { PointProbe, StaticSummary } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { example, newSession, ok } from "./helpers.ts"

/*
 * A pressure on part of a face, against a hand calculation. The plate with a hole (200 × 100 ×
 * 5 mm, z 0..5) is held fixed on its whole bottom and pressed by p = 10 MPa on a disc patch of
 * radius r = 10 mm on its top, well away from the hole and the edges.
 *
 * - The reaction is the pressure's resultant: F = p π r² = 3,141.6 N, along +Z.
 * - Under the middle of the patch the plate is a short column (20 mm across, 5 mm tall) on a
 *   fixed base: it cannot spread sideways, so it is in uniaxial strain. Then σzz = −p and
 *   σxx = σyy = ν/(1 − ν) σzz, so the smallest principal stress is −p and the von Mises stress is
 *   p (1 − 2ν)/(1 − ν) (Timoshenko and Goodier, Theory of Elasticity, laterally confined
 *   compression).
 */

const P = 10
const R = 10
const NU = 0.3

describe("a pressure on a disc patch", () => {
  it("gives the hand-calculated reaction and stress under the patch", async () => {
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: example("plate-with-hole") })
    await ok(session, {
      cmd: "material.assign",
      custom: { name: "Steel", E: "210 GPa", nu: NU, density: "7.85 g/cm^3" },
    })
    await ok(session, { cmd: "support.add", kind: "fixed", target: "face.bottom" })
    await ok(session, {
      cmd: "load.add",
      kind: "pressure",
      target: { patch: { on: "face.top", center: [50, 0, 5], radius: `${R} mm` } },
      value: `${P} MPa`,
    })
    await ok(session, { cmd: "mesh.set", size: "2.5 mm" })
    await ok(session, { cmd: "study.run" })
    const summary = (await ok(session, { cmd: "results.summary" })).value as StaticSummary

    const resultant = P * Math.PI * R * R
    const [reaction] = summary.reactions
    expect(reaction?.force[2] ?? 0).toBeCloseTo(resultant, -1)
    expect(Math.abs((reaction?.magnitude ?? 0) / resultant - 1)).toBeLessThan(0.01)
    expect(Math.hypot(reaction?.force[0] ?? 0, reaction?.force[1] ?? 0)).toBeLessThan(
      1e-3 * resultant,
    )

    const probe = (await ok(session, { cmd: "results.probe", at: [50, 0, 2.5] }))
      .value as PointProbe
    const smallest = Math.min(...probe.principal)
    expect(Math.abs(smallest / -P - 1)).toBeLessThan(0.1)
    const vonMises = (P * (1 - 2 * NU)) / (1 - NU)
    expect(Math.abs(probe.vonMises / vonMises - 1)).toBeLessThan(0.15)

    // Away from the patch nothing presses on the plate.
    const outside = (await ok(session, { cmd: "results.probe", at: [-50, 0, 2.5] }))
      .value as PointProbe
    expect(outside.vonMises).toBeLessThan(0.05 * P)
  }, 300_000)
})
