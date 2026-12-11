import type { StaticSummary } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { answer, example, newSession, ok, staticOf } from "./helpers.ts"

/*
 * Nonlinear static through the product (PRD H10): a bar pulled past yield on a cited bilinear
 * curve and let go, the verdict on plastic strain, the refusal of a load the bar cannot carry,
 * and a thin strip bent far in a linear run being told to switch large deformation on.
 */

const plane = (normal: string) => ({ query: { kind: "plane", normal } })
const sliding = ["-X", "-Y", "-Z"].map((normal) => ({
  cmd: "support.add",
  kind: "sliding",
  target: plane(normal),
}))

/** Bilinear: 250 MPa at first yield, 300 MPa at 10% plastic strain, cited as the test's own. */
const steel = (points: readonly { stress: string; strain: number }[]) => ({
  cmd: "material.assign",
  custom: {
    name: "Test steel",
    E: "200 GPa",
    nu: 0.3,
    density: "7.85 g/cm^3",
    yield: "250 MPa",
    plastic: { points, source: "A bilinear curve stated by this test" },
  },
})
const BILINEAR = [
  { stress: "250 MPa", strain: 0 },
  { stress: "300 MPa", strain: 0.1 },
]

const pull = async (
  force: string,
  material: unknown,
  extra: readonly unknown[] = [],
): Promise<StaticSummary> => {
  const session = newSession()
  await ok(session, { cmd: "geometry.import", path: example("cantilever") })
  await ok(session, material)
  for (const support of sliding) await ok(session, support)
  await ok(session, {
    cmd: "load.add",
    kind: "force",
    target: plane("+X"),
    value: force,
    direction: "+X",
  })
  await ok(session, { cmd: "mesh.set", size: "5 mm" })
  for (const command of extra) await ok(session, command)
  await ok(session, { cmd: "study.run" })
  return staticOf(await answer(session, { cmd: "results.summary" }))
}

describe("a bar pulled past yield (bilinear curve, 100 mm², 27 kN)", () => {
  it("yields locally within the limit, springs back with L·εp, and passes its gates", async () => {
    const summary = await pull("27 kN", steel(BILINEAR), [
      { cmd: "study.set", analysis: { type: "static", plasticity: true, unload: true } },
    ])
    // σ = 270 MPa: εp = (270 − 250) / 500 = 4%, the set L·εp = 4 mm.
    expect(summary.verdict.outcome).toBe("yieldsLocally")
    // The set is the end's 4 mm along the bar and its plastic narrowing (ν = 0.5) across it.
    expect(summary.verdict.headline).toMatch(
      /^Yields locally: 4% plastic strain at .*, below the 5% default limit, taken from steel; springs back with 4\.01 mm permanent set\.$/,
    )
    const nonlinear = summary.nonlinear
    expect(nonlinear?.reached).toBe(1)
    expect(nonlinear?.plasticStrain?.peak?.value).toBeCloseTo(0.04, 4)
    expect(nonlinear?.plasticStrain?.yieldedShare).toBeCloseTo(1, 3)
    expect(nonlinear?.unloaded?.permanentSet.value).toBeCloseTo(Math.hypot(4, 0.2, 0.2), 2)
    expect(nonlinear?.incrementCheck?.maxIncrement).toEqual({ first: 0.1, second: 0.05 })
    const status = (id: string) => summary.quality.checks.find((c) => c.id === id)?.status
    expect(status("increments")).toBe("pass")
    expect(status("incrementSize")).toBe("pass")
    expect(status("curveRange")).toBe("pass")
    expect(status("equilibrium")).toBe("pass")
    expect(summary.verdict.notes.join(" ")).toContain("a default taken from steel")
    expect(summary.verdict.notes.join(" ")).not.toContain("target safety factor")
  }, 240_000)

  it("fails past a limit the study sets", async () => {
    const summary = await pull("27 kN", steel(BILINEAR), [
      { cmd: "study.set", analysis: { type: "static", plasticity: true }, maxPlasticStrain: 0.02 },
    ])
    expect(summary.verdict.outcome).toBe("fails")
    expect(summary.verdict.headline).toContain("above the study's 2% limit")
  }, 240_000)

  it("refuses a load past the limit load, saying how much of it was carried", async () => {
    const summary = await pull("27.5 kN", steel([{ stress: "250 MPa", strain: 0 }]), [
      { cmd: "study.set", analysis: { type: "static", plasticity: true } },
    ])
    expect(summary.status).toBe("refused")
    expect(summary.verdict.headline).toBe("No result: the part could not carry the whole load.")
    // A perfectly plastic bar carries σy·A = 25 kN: 91% of 27.5 kN.
    const reached = summary.nonlinear?.reached ?? NaN
    expect(reached * 27.5).toBeGreaterThan(24)
    expect(reached * 27.5).toBeLessThanOrEqual(25.0001)
  }, 240_000)

  it("refuses to run plasticity on a material without a curve", async () => {
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: example("cantilever") })
    await ok(session, { cmd: "material.assign", material: "steel-1018" })
    for (const support of sliding) await ok(session, support)
    await ok(session, {
      cmd: "load.add",
      kind: "force",
      target: plane("+X"),
      value: "10 kN",
      direction: "+X",
    })
    await ok(session, { cmd: "study.set", analysis: { type: "static", plasticity: true } })
    const check = await answer(session, { cmd: "study.check" })
    expect(JSON.stringify(check)).toContain("PlasticCurveMissing")
  })
})
