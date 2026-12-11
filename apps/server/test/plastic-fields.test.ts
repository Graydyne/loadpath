import { describe, expect, it } from "vitest"
import { answer, example, fail, newSession, ok } from "./helpers.ts"

/*
 * The plastic strain as a result field (PRD H10): render, probe and list read it on a run with
 * plasticity, and refuse it in words on a run without. The bar is pulled to σ = 270 MPa on a
 * bilinear curve (250 MPa at first yield, 300 MPa at 10%), so εp = 4% everywhere.
 */

const plane = (normal: string) => ({ query: { kind: "plane", normal } })

const pulledBar = async (plasticity: boolean) => {
  const session = newSession()
  await ok(session, { cmd: "geometry.import", path: example("cantilever") })
  await ok(session, {
    cmd: "material.assign",
    custom: {
      name: "Test steel",
      E: "200 GPa",
      nu: 0.3,
      density: "7.85 g/cm^3",
      yield: "250 MPa",
      plastic: {
        points: [
          { stress: "250 MPa", strain: 0 },
          { stress: "300 MPa", strain: 0.1 },
        ],
        source: "A bilinear curve stated by this test",
      },
    },
  })
  for (const normal of ["-X", "-Y", "-Z"])
    await ok(session, { cmd: "support.add", kind: "sliding", target: plane(normal) })
  await ok(session, {
    cmd: "load.add",
    kind: "force",
    target: plane("+X"),
    value: plasticity ? "27 kN" : "20 kN",
    direction: "+X",
  })
  await ok(session, { cmd: "mesh.set", size: "5 mm" })
  if (plasticity)
    await ok(session, { cmd: "study.set", analysis: { type: "static", plasticity: true } })
  await ok(session, { cmd: "study.run" })
  return session
}

describe("the plastic strain field", () => {
  it("draws, probes and lists the plastic strain of a plastic run", async () => {
    const session = await pulledBar(true)
    const render = await answer(session, { cmd: "results.render", field: "plasticStrain" })
    expect(render.annotations.legend?.heading).toContain("Equivalent plastic strain")
    // Drawn in percent: 4% everywhere, the legend's top a step above it.
    const top = render.annotations.legend?.range[1] ?? NaN
    expect(top).toBeGreaterThanOrEqual(3.999)
    expect(top).toBeLessThan(4.1)
    const probe = await answer(session, { cmd: "results.probe", at: [50, 5, 5] })
    expect("plasticStrain" in probe ? probe.plasticStrain : NaN).toBeCloseTo(0.04, 4)
    const listed = await answer(session, {
      cmd: "results.list",
      path: { from: [10, 5, 5], to: [90, 5, 5], points: 3 },
      fields: ["plasticStrain"],
    })
    const at = listed.columns.findIndex((c) => c.key === "plasticStrain")
    expect(listed.columns[at]?.unit).toBe("%")
    const rows = listed.format === "json" ? listed.rows : []
    expect(rows).toHaveLength(3)
    for (const row of rows) expect(row[at]).toBeCloseTo(4, 2)
  }, 240_000)

  it("refuses the plastic strain of a run without plasticity, saying how to get one", async () => {
    const session = await pulledBar(false)
    const refused = await fail(session, { cmd: "results.render", field: "plasticStrain" })
    expect(refused.message).toContain("This run has no plastic strain")
    expect(refused.fix).toContain('"plasticity":true')
    const probe = await answer(session, { cmd: "results.probe", at: [50, 5, 5] })
    expect(probe).not.toHaveProperty("plasticStrain")
  }, 240_000)
})
