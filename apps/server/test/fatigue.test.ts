import { describe, expect, it } from "vitest"
import { answer, example, fail, newSession, ok, problemsIn, summaryOf } from "./helpers.ts"

/*
 * Fatigue studies through the product path (import, commands, study.run, results.summary) on real
 * CalculiX solves: life from the static stress and the material's S-N data, read only at trusted
 * nodes, refused without data, and judged against the cycles required.
 */

const KSI = 6.894757
const plane = (normal: string) => ({ query: { kind: "plane", normal } })

/** Shigley Example 6-2's 1050 HR steel, with its estimated S-N line (S'e = 0.5 Su, f = 0.86). */
const steel1050 = {
  name: "1050 HR steel",
  E: "207 GPa",
  nu: 0.29,
  density: "7.85 g/cm^3",
  yield: `${50 * KSI} MPa`,
  ultimate: `${90 * KSI} MPa`,
  fatigue: {
    kind: "endurance",
    limit: `${45 * KSI} MPa`,
    f: 0.86,
    source: "Budynas and Nisbett, Shigley's 10th ed., Example 6-2",
  },
}

/** The 100 × 10 × 10 mm bar held so its stress is uniform: σ = F / 100 mm². */
const axialBar = async (material: unknown, force: string, settings: Record<string, unknown>) => {
  const session = newSession()
  await ok(session, { cmd: "geometry.import", path: example("cantilever") })
  await ok(session, { cmd: "material.assign", custom: material })
  await ok(session, { cmd: "mesh.set", size: "5 mm" })
  for (const normal of ["-X", "-Y", "-Z"])
    await ok(session, { cmd: "support.add", kind: "sliding", target: plane(normal) })
  await ok(session, {
    cmd: "load.add",
    kind: "force",
    target: plane("+X"),
    value: force,
    direction: "+X",
  })
  await ok(session, { cmd: "study.set", ...settings })
  return session
}

const shigleyLife = (sigma: number, su: number, se: number, f: number) => {
  const a = (f * su) ** 2 / se
  const b = -Math.log10((f * su) / se) / 3
  return (sigma / a) ** (1 / b)
}

describe("a fatigue study of a uniformly stressed bar", () => {
  it("reads the life off the material's S-N line and holds against the cycles required", async () => {
    // 48 kpsi fully reversed on 100 mm², polished, 50 % survival: the specimen itself.
    const session = await axialBar(steel1050, `${48 * KSI * 100} N`, {
      analysis: { type: "fatigue", surface: "polished", reliability: 0.5, loading: "bending" },
      minLife: "1e5",
    })
    await ok(session, { cmd: "study.run" })
    const s = summaryOf("fatigue", await answer(session, { cmd: "results.summary" }))
    const want = shigleyLife(48 * KSI, 90 * KSI, 45 * KSI, 0.86)
    expect(s.status).not.toBe("refused")
    expect(Math.abs((s.life.cycles ?? 0) / want - 1)).toBeLessThan(0.01)
    expect(Math.abs(s.governing.amplitude / (48 * KSI) - 1)).toBeLessThan(0.001)
    expect(s.verdict.outcome).toBe("holds")
    expect(s.verdict.headline).toMatch(
      /^Holds: lasts about 4\d\d,000 cycles at .+ \(100,000 cycles required\), fatigue safety factor 1\.\d\d\.$/,
    )
    expect(s.factors).toEqual({ surface: 1, size: 1, load: 1, reliability: 1, temperature: 1 })
    expect(s.quality.checks.map((c) => c.id)).toContain("notch")
    expect(s.verdict.notes.some((n) => n.startsWith("Not modelled: welded joints"))).toBe(true)
    // The static solve's stress stays readable: the probe answers as for a static study.
    const probe = await answer(session, { cmd: "results.probe", at: [50, 0, 5] })
    expect(probe).toBeDefined()
    // The damage plot: Miner's sum of the required 100,000 cycles, uniform along the bar.
    const picture = await answer(session, { cmd: "results.render", field: "damage" })
    expect(JSON.stringify(picture.annotations)).toContain("Fatigue damage")
  })

  it("is refused with a fix when the material has no fatigue data, and the check says so first", async () => {
    const { fatigue: _, ...noData } = steel1050
    const session = await axialBar(noData, "10 kN", {
      analysis: { type: "fatigue" },
      minLife: "1e6",
    })
    const check = await answer(session, { cmd: "study.check" })
    const problem = check.problems.find((p) => p.code === "NoFatigueData")
    expect(problem?.severity).toBe("error")
    expect(problem?.message).toContain("Loadpath does not guess a curve")
    const run = await fail(session, { cmd: "study.run" })
    expect(problemsIn(run).map((p) => p.code)).toContain("NoFatigueData")
  })

  it("warns before the run when no required life is set, and leaves the life unjudged", async () => {
    const session = await axialBar(steel1050, `${48 * KSI * 100} N`, {
      analysis: { type: "fatigue", surface: "polished", reliability: 0.5, loading: "bending" },
    })
    const check = await answer(session, { cmd: "study.check" })
    expect(check.problems.find((p) => p.code === "NoFatigueCycles")?.severity).toBe("warning")
    await ok(session, { cmd: "study.run" })
    const s = summaryOf("fatigue", await answer(session, { cmd: "results.summary" }))
    expect(s.verdict.outcome).toBe("unchecked")
    expect(s.safetyFactor).toBeNull()
  })
})

describe("a fatigue study of a part with a sharp inside corner", () => {
  it("never reads the life at the singular corner: it governs at the trusted peak", async () => {
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
    await ok(session, { cmd: "material.assign", material: "al-6061-t6" })
    await ok(session, { cmd: "support.add", kind: "fixed", target: "face.bottom" })
    await ok(session, {
      cmd: "load.add",
      kind: "force",
      target: "face.top",
      value: "100 N",
      direction: "+Y",
    })
    await ok(session, { cmd: "mesh.set", size: "2 mm" })
    await ok(session, { cmd: "study.set", analysis: { type: "fatigue" }, minLife: "1e6" })
    await ok(session, { cmd: "study.run" })
    const s = summaryOf("fatigue", await answer(session, { cmd: "results.summary" }))
    const corner = s.static.singularities.find((x) => x.edge !== undefined)
    expect(corner?.region).toBe("the inside corner between the base and the wall")
    expect(s.governing.region).not.toBe(corner?.region)
    // The governing stress is the trusted peak, never the corner's larger, mesh-dependent one.
    const trusted = s.static.peaks.vonMises.value ?? 0
    expect(Math.abs(Math.abs(s.governing.value) / trusted - 1)).toBeLessThan(1e-9)
    expect(corner?.stress?.refined ?? 0).toBeGreaterThan(trusted)
  })
})
