import { describe, expect, it } from "vitest"
import { example, newSession, ok, solve, textsOf } from "./helpers.ts"

/*
 * Bodies and their materials through a real run (assemblies spec 01): two bonded strips, steel
 * and aluminium, pulled along their length. Each strip's stress is its stiffness share (σ = E F /
 * ΣEA: 148.1 MPa in the steel, 51.85 MPa in the aluminium), each is judged by its own yield, and
 * the verdict names the body that governs.
 */

const STEEL = { name: "Steel", E: "200 GPa", nu: 0.3, density: "7.85 g/cm^3", yield: "250 MPa" }
const ALUMINIUM = {
  name: "Aluminium",
  E: "70 GPa",
  nu: 0.3,
  density: "2.7 g/cm^3",
  yield: "40 MPa",
}

const bimetal = [
  { cmd: "geometry.import", path: example("bimetal-bar") },
  { cmd: "material.assign", custom: STEEL, target: "body1" },
  { cmd: "material.assign", custom: ALUMINIUM, target: "body2" },
  { cmd: "mesh.set", size: "2.5 mm" },
  {
    cmd: "support.add",
    kind: "sliding",
    target: { query: { kind: "plane", normal: "-X" } },
  },
  {
    cmd: "support.add",
    kind: "sliding",
    target: { query: { kind: "plane", normal: "-Y", near: [50, 0, 2.5], count: 1 } },
  },
  {
    cmd: "support.add",
    kind: "sliding",
    target: { query: { kind: "plane", normal: "-Z" } },
  },
  {
    cmd: "load.add",
    kind: "force",
    target: { query: { kind: "plane", normal: "+X", near: [100, 5, 2.5], count: 1 } },
    value: "7407.407 N",
    direction: "+X",
  },
  {
    cmd: "load.add",
    kind: "force",
    target: { query: { kind: "plane", normal: "+X", near: [100, 15, 2.5], count: 1 } },
    value: "2592.593 N",
    direction: "+X",
  },
] as const

describe("a run on two bodies of two materials", () => {
  it("gives each body its own peak and safety factor, and names the governing body", async () => {
    const session = newSession()
    for (const c of bimetal) await ok(session, c)
    const summary = await solve(session)
    const bodies = summary.bodies ?? []
    expect(bodies.map((b) => [b.body, b.name, b.material])).toEqual([
      ["body1", "the steel strip", "Steel"],
      ["body2", "the aluminium strip", "Aluminium"],
    ])
    const [steel, aluminium] = bodies
    // The averaged peak sits at a support corner a little above the uniform value: within 5%.
    expect(steel?.peakVonMises).toBeGreaterThan(148.15 * 0.95)
    expect(steel?.peakVonMises).toBeLessThan(148.15 * 1.05)
    expect(aluminium?.peakVonMises).toBeGreaterThan(51.85 * 0.95)
    expect(aluminium?.peakVonMises).toBeLessThan(51.85 * 1.05)
    // Each by its own yield: the aluminium (40 / 51.85 < 1) governs, not the steel (250 / 148).
    expect(aluminium?.minSafetyFactor).toBeLessThan(1)
    expect(steel?.minSafetyFactor).toBeGreaterThan(1.5)
    expect(summary.peaks.governing?.body).toBe("body2")
    expect(summary.peaks.safetyFactor.min).toBeCloseTo(aluminium?.minSafetyFactor ?? 0, 1)
    expect(summary.limits.yield).toBe(40)
    expect(summary.verdict.outcome).toBe("yields")
    for (const text of textsOf(summary)) expect(text).not.toMatch(/\bbody[0-9]+\b|\bb[0-9]+\b/)
  }, 120_000)

  it("says in the verdict diff which body the weakest spot moved to", async () => {
    const session = newSession()
    for (const c of bimetal) await ok(session, c)
    await solve(session)
    // A stronger aluminium: the steel strip governs now.
    await ok(session, {
      cmd: "material.assign",
      custom: { ...ALUMINIUM, yield: "400 MPa" },
      target: "body2",
    })
    const after = await solve(session)
    expect(after.peaks.governing?.body).toBe("body1")
    const text = after.diff?.text ?? ""
    expect(text).toMatch(
      /The weakest spot moved from the aluminium strip, at [^.]*, to the steel strip, at /,
    )
    expect(text).not.toMatch(/now no verdict/)
    expect(text).not.toMatch(/\bbody[0-9]+\b/)
  }, 240_000)
})
