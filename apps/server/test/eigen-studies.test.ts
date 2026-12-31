import { describe, expect, it } from "vitest"
import { answer, example, fail, newSession, ok, summaryOf } from "./helpers.ts"

/*
 * Frequency and buckling studies through the product path (import, commands, study.run,
 * results.summary) on examples/cantilever.step, a 100 x 10 x 10 mm bar along X.
 */

const plane = (normal: string) => ({ query: { kind: "plane", normal } })
const steel = { name: "Steel", E: "210 GPa", nu: 0.3, density: "7.85 g/cm^3", yield: "250 MPa" }
const I = 10 ** 4 / 12

const bar = async (commands: readonly unknown[], size = "4 mm") => {
  const session = newSession()
  await ok(session, { cmd: "geometry.import", path: example("cantilever") })
  await ok(session, { cmd: "material.assign", custom: steel })
  await ok(session, { cmd: "mesh.set", size })
  for (const c of commands) await ok(session, c)
  await ok(session, { cmd: "study.run" })
  return session
}

describe("a frequency study", () => {
  it("finds the cantilever's first bending pair and leaves it unchecked without a criterion", async () => {
    const session = await bar([
      { cmd: "support.add", kind: "fixed", target: plane("-X") },
      { cmd: "study.set", analysis: { type: "modal", modes: 4 } },
    ])
    const s = summaryOf("modal", await answer(session, { cmd: "results.summary" }))
    // Euler-Bernoulli, λ1 = 1.87510 (Blevins, Table 8-1).
    const f1 = (1.8751 ** 2 / (2 * Math.PI)) * Math.sqrt((210_000 * I) / (7.85e-9 * 100 * 100 ** 4))
    expect(s.analysis).toBe("modal")
    expect(s.modes).toHaveLength(4)
    expect(Math.abs((s.modes[0]?.frequency ?? 0) / f1 - 1)).toBeLessThan(0.02)
    expect(s.modes[0]?.pairedWith).toBe(2)
    expect(s.rigidModes).toEqual({ count: 0, motions: "" })
    expect(s.verdict.outcome).toBe("unchecked")
    expect(s.verdict.fix).toMatchObject({ cmd: "study.set" })
    expect(s.quality.checks.map((c) => c.id)).toEqual([
      "mesh",
      "solver",
      "modesFound",
      "rigidModes",
      "massParticipation",
    ])
    // A frequency study has no stress fields: the probe says where its numbers are.
    const probe = await fail(session, { cmd: "results.probe", at: [50, 0, 5] })
    expect(probe.code).toBe("NoResults")
    expect(probe.message).toContain("frequency study")
  })

  /*
   * A square bar bends equally easily every way across its length, so its first two modes are one
   * motion and the solver may split it along any two directions. Here a 4 mm mesh came out along Y
   * and Z and a 3 mm one between them; on Linux the 4 mm one did too, and was named differently.
   */
  it("describes an equal pair by the directions both share, whatever mix the mesh gives", async () => {
    const motions = await Promise.all(
      ["4 mm", "3 mm"].map(async (size) => {
        const session = await bar(
          [
            { cmd: "support.add", kind: "fixed", target: plane("-X") },
            { cmd: "study.set", analysis: { type: "modal", modes: 4 } },
          ],
          size,
        )
        const s = summaryOf("modal", await answer(session, { cmd: "results.summary" }))
        return s.modes.map((m) => m.motion)
      }),
    )
    const [coarse, fine] = motions
    expect(coarse?.[0]).toMatch(
      /^the corner where the \+X side .*, moving in any direction across X$/,
    )
    expect(coarse?.[1]).toBe(coarse?.[0])
    expect(fine?.slice(0, 2)).toEqual(coarse?.slice(0, 2))
  })

  it("holds against a minimum frequency below the first mode", async () => {
    const session = await bar([
      { cmd: "support.add", kind: "fixed", target: plane("-X") },
      { cmd: "study.set", analysis: { type: "modal", modes: 2 }, minFrequency: "500 Hz" },
    ])
    const s = summaryOf("modal", await answer(session, { cmd: "results.summary" }))
    expect(s.verdict.outcome).toBe("holds")
    expect(s.verdict.headline).toMatch(
      /^Holds: the first mode, 8\d\d(\.\d)? Hz, is above the 500 Hz minimum\.$/,
    )
  })

  it("counts and skips the six rigid modes of a free part", async () => {
    const session = await bar([{ cmd: "study.set", analysis: { type: "modal", modes: 2 } }])
    const s = summaryOf("modal", await answer(session, { cmd: "results.summary" }))
    expect(s.rigidModes.count).toBe(6)
    expect(s.modes).toHaveLength(2)
    expect(s.modes[0]?.frequency).toBeGreaterThan(1000)
    expect(s.quality.checks.find((c) => c.id === "rigidModes")?.status).toBe("pass")
  })
})

describe("a buckling study", () => {
  it("finds the fixed-free column's Euler load and names the load it must stay under", async () => {
    const session = await bar([
      { cmd: "support.add", kind: "fixed", target: plane("-X") },
      { cmd: "load.add", kind: "force", target: plane("+X"), value: "1 kN", direction: "-X" },
      { cmd: "study.set", analysis: { type: "buckling", modes: 2 }, minLoadFactor: 3 },
    ])
    const s = summaryOf("buckling", await answer(session, { cmd: "results.summary" }))
    // Timoshenko and Gere §2.1: P = π²EI/(2L)².
    const critical = (Math.PI ** 2 * 210_000 * I) / 200 ** 2
    expect(s.analysis).toBe("buckling")
    expect(Math.abs(((s.factors[0]?.factor ?? 0) * 1000) / critical - 1)).toBeLessThan(0.02)
    expect(s.reversed).toEqual([])
    expect(s.verdict.outcome).toBe("holds")
    // The square column buckles any way across its length: its two factors are one shape.
    expect(s.factors.map((f) => f.motion)).toEqual([
      expect.stringMatching(/moving in any direction across X$/),
      s.factors[0]?.motion,
    ])
    expect(s.criticalLoads[0]?.value).toMatch(/^4[23](\.\d+)? kN$/)
    expect(s.verdict.notes[0]).toContain("No knockdown applied")
    expect(s.quality.checks.find((c) => c.id === "equilibrium")?.status).toBe("pass")
    // Yield: 1 kN on 100 mm² is 10 MPa, a safety factor of 25 against 250 MPa.
    expect(s.preload.safetyFactor).toBeGreaterThan(20)
  })

  it("gives no verdict when the load bends the part too far for a linear analysis", async () => {
    // Bent sideways: the tip moves PL³/3EI = 12 mm of a 101 mm part, long before it buckles.
    const session = await bar([
      {
        cmd: "material.assign",
        custom: { ...steel, name: "Soft", E: "33 GPa", yield: "5000 MPa" },
      },
      { cmd: "support.add", kind: "fixed", target: plane("-X") },
      { cmd: "load.add", kind: "force", target: plane("+X"), value: "1 kN", direction: "-Z" },
      { cmd: "study.set", analysis: { type: "buckling", modes: 2 }, minLoadFactor: 1.5 },
    ])
    const s = summaryOf("buckling", await answer(session, { cmd: "results.summary" }))
    expect(s.factors[0]?.factor).toBeGreaterThan(1.5)
    expect(s.preload.safetyFactor).toBeGreaterThan(1.5)
    expect(s.verdict).toMatchObject({ outcome: "unchecked", pass: null })
    expect(s.verdict.headline).toMatch(/^No verdict: the part moves 1[12](\.\d)? % of its size/)
  })

  it("refuses when the load only pulls", async () => {
    const session = await bar([
      { cmd: "support.add", kind: "fixed", target: plane("-X") },
      { cmd: "load.add", kind: "force", target: plane("+X"), value: "1 kN", direction: "+X" },
      { cmd: "study.set", analysis: { type: "buckling", modes: 2 } },
    ])
    const s = summaryOf("buckling", await answer(session, { cmd: "results.summary" }))
    expect(s.verdict.outcome).toBe("refused")
    expect(s.verdict.headline).toBe("No buckling factor: every mode found needs the load reversed.")
    expect(s.reversed.length).toBeGreaterThan(0)
  })
})
