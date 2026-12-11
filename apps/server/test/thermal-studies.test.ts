import { describe, expect, it } from "vitest"
import { answer, example, fail, newSession, ok, pointOf, summaryOf } from "./helpers.ts"

/*
 * Heat studies through the product path (import, commands, study.run, results.summary) on
 * examples/cantilever.step, a 100 x 10 x 10 mm bar along X.
 */

const plane = (normal: string) => ({ query: { kind: "plane", normal } })
const steel = {
  name: "Steel",
  E: "210 GPa",
  nu: 0.3,
  density: "7.85 g/cm^3",
  yield: "250 MPa",
  conductivity: "50 W/(m*K)",
  expansion: "12e-6 /K",
  specificHeat: "500 J/(kg*K)",
}

const bar = async (commands: readonly unknown[]) => {
  const session = newSession()
  await ok(session, { cmd: "geometry.import", path: example("cantilever") })
  await ok(session, { cmd: "material.assign", custom: steel })
  await ok(session, { cmd: "mesh.set", size: "4 mm" })
  for (const c of commands) await ok(session, c)
  await ok(session, { cmd: "study.run" })
  return session
}

describe("a steady thermal study", () => {
  it("conducts through the bar, balances its heat and judges the hottest point", async () => {
    const session = await bar([
      { cmd: "study.set", analysis: { type: "thermal" }, maxTemperature: "85 °C" },
      { cmd: "thermal.add", kind: "temperature", target: plane("-X"), value: "100 °C" },
      { cmd: "thermal.add", kind: "temperature", target: plane("+X"), value: "20 °C" },
    ])
    const s = summaryOf("thermal", await answer(session, { cmd: "results.summary" }))
    expect(s.status).not.toBe("refused")
    expect(s.temperature.max.value).toBeCloseTo(100, 3)
    expect(s.temperature.min.value).toBeCloseTo(20, 3)
    // q = k ΔT / L = 50 × 80 / 0.1 = 40 kW/m² through 100 mm²: 4 W.
    expect(s.boundaries.map((b) => Math.round(b.heat * 1000) / 1000)).toEqual([4, -4])
    expect(s.heatFlux.max.value).toBeCloseTo(40_000, -2)
    expect(s.balance.residualPct).toBeLessThan(0.1)
    expect(s.quality.checks.map((c) => [c.id, c.status])).toEqual([
      ["mesh", "pass"],
      ["solver", "pass"],
      ["heatBalance", "pass"],
      ["convergence", "pass"],
    ])
    expect(s.verdict.outcome).toBe("fails")
    expect(s.verdict.headline).toBe(
      "Fails: the hottest point is 100 °C, 15 K over the 85 °C limit.",
    )
    expect(s.verdict.notes.join(" ")).toContain("no contact conductance")
    // Plain words, never a face id.
    expect(s.verdict.detail).not.toMatch(/\bf\d+\b/)
  })

  it("refuses heat with nowhere to go before it solves", async () => {
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: example("cantilever") })
    await ok(session, { cmd: "material.assign", custom: steel })
    await ok(session, { cmd: "study.set", analysis: { type: "thermal" } })
    await ok(session, { cmd: "thermal.add", kind: "heatPower", target: plane("-X"), value: "5 W" })
    const check = await answer(session, { cmd: "study.check" })
    expect(JSON.stringify(check)).toContain("NoHeatPath")
    const run = await fail(session, { cmd: "study.run" })
    expect(run.code).toBe("CheckFailed")
  })

  it("cools a heated bar by convection and reports where the heat goes", async () => {
    const session = await bar([
      { cmd: "study.set", analysis: { type: "thermal" } },
      { cmd: "thermal.add", kind: "heatPower", target: plane("-X"), value: "2 W" },
      {
        cmd: "thermal.add",
        kind: "convection",
        target: { query: { kind: "plane", normal: "+X" } },
        ambient: "20 °C",
        coefficient: "25 W/(m^2*K)",
      },
      {
        cmd: "thermal.add",
        kind: "convection",
        target: { query: { kind: "plane", normal: "+Y" } },
        ambient: "20 °C",
        coefficient: "25 W/(m^2*K)",
      },
    ])
    const s = summaryOf("thermal", await answer(session, { cmd: "results.summary" }))
    expect(s.verdict.outcome).toBe("unchecked")
    expect(s.boundaries[0]?.heat).toBeCloseTo(2, 6)
    expect(s.balance.residualPct).toBeLessThan(0.1)
    expect(s.verdict.detail).toMatch(/2 W in; 2 W leaves by convection\.$/)
  })
})

/** The bar held so it cannot grow along X, but free across: σx = −E α ΔT (Timoshenko and Goodier, ch. 13). */
const heldEnds = [
  { cmd: "support.add", kind: "sliding", target: plane("-X") },
  { cmd: "support.add", kind: "sliding", target: plane("+X") },
  { cmd: "support.add", kind: "sliding", target: plane("-Y") },
  { cmd: "support.add", kind: "sliding", target: plane("-Z") },
]

describe("a uniform temperature in a static study", () => {
  it("stresses a bar whose ends cannot move by −E α ΔT", async () => {
    const session = await bar([
      ...heldEnds,
      { cmd: "load.add", kind: "temperature", value: "120 °C" },
    ])
    const s = summaryOf("static", await answer(session, { cmd: "results.summary" }))
    // 210 GPa × 12e-6 /K × 100 K = 252 MPa, uniform.
    expect(Math.abs((s.peaks.vonMises.value ?? 0) / 252 - 1)).toBeLessThan(0.02)
    const probe = pointOf(await answer(session, { cmd: "results.probe", at: [50, 5, 5] }))
    expect(probe.principal[2]).toBeCloseTo(-252, -1)
  })

  it("is refused in a buckling study, in study.check and study.run alike", async () => {
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: example("cantilever") })
    await ok(session, { cmd: "material.assign", custom: steel })
    for (const c of heldEnds) await ok(session, c)
    await ok(session, { cmd: "load.add", kind: "temperature", value: "120 °C" })
    await ok(session, { cmd: "study.set", analysis: { type: "buckling" } })
    expect(JSON.stringify(await answer(session, { cmd: "study.check" }))).toContain(
      "cannot take a temperature load",
    )
    expect((await fail(session, { cmd: "study.run" })).code).toBe("CheckFailed")
  })
})

describe("a thermal stress study", () => {
  it("loads the stress solve with the heat solve's temperatures, node for node", async () => {
    const session = await bar([
      ...heldEnds,
      { cmd: "study.set", analysis: { type: "thermalStress", referenceTemperature: "20 °C" } },
      { cmd: "thermal.add", kind: "temperature", target: plane("-X"), value: "120 °C" },
      { cmd: "thermal.add", kind: "temperature", target: plane("+X"), value: "20 °C" },
    ])
    const s = summaryOf("thermalStress", await answer(session, { cmd: "results.summary" }))
    expect(s.status).not.toBe("refused")
    expect(s.temperature.max.value).toBeCloseTo(120, 3)
    expect(s.temperature.min.value).toBeCloseTo(20, 3)
    expect(s.heat?.balance.residualPct).toBeLessThan(0.1)
    expect(s.quality.checks[0]?.id).toBe("heatBalance")
    // Held at both ends: σx = −E α (T_mean − T_ref) = −210000 × 12e-6 × 50 = −126 MPa at mid-length.
    const probe = pointOf(await answer(session, { cmd: "results.probe", at: [50, 5, 5] }))
    expect(Math.abs(probe.principal[2] / -126 - 1)).toBeLessThan(0.05)
    expect(s.verdict.detail).toContain("Temperatures 20 to 120 °C, stress-free at 20 °C.")
  })

  it("refuses a study with neither thermal loads nor a temperature load", async () => {
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: example("cantilever") })
    await ok(session, { cmd: "material.assign", custom: steel })
    for (const c of heldEnds) await ok(session, c)
    await ok(session, { cmd: "study.set", analysis: { type: "thermalStress" } })
    expect(JSON.stringify(await answer(session, { cmd: "study.check" }))).toContain("NoThermal")
  })
})
