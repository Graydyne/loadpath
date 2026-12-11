import { describe, expect, it } from "vitest"
import type { HeatPointProbe, HeatRegionProbe, ProbeResult } from "@loadpath/contracts"
import { answer, example, fail, newSession, ok } from "./helpers.ts"

/*
 * Drawing a heat solve: results.render takes the fields a thermal study publishes and refuses the
 * ones it does not, naming those it does; view.set holds to the same list.
 */

const plane = (normal: "+X" | "-X") => ({ query: { kind: "plane" as const, normal } })
const steel = {
  name: "Steel",
  E: "210 GPa",
  nu: 0.3,
  density: "7.85 g/cm^3",
  yield: "250 MPa",
  conductivity: "50 W/(m*K)",
}

const heatedBar = async () => {
  const session = newSession()
  await ok(session, { cmd: "geometry.import", path: example("cantilever") })
  await ok(session, { cmd: "material.assign", custom: steel })
  await ok(session, { cmd: "mesh.set", size: "4 mm" })
  await ok(session, { cmd: "study.set", analysis: { type: "thermal" } })
  await ok(session, {
    cmd: "thermal.add",
    kind: "temperature",
    target: plane("-X"),
    value: "100 °C",
  })
  await ok(session, {
    cmd: "thermal.add",
    kind: "temperature",
    target: plane("+X"),
    value: "20 °C",
  })
  await ok(session, { cmd: "study.run" })
  return session
}

/** A heat run's probe of a point: temperature and heat flux, no stress. */
const heatPoint = (p: ProbeResult): HeatPointProbe => {
  if (!("at" in p) || "vonMises" in p) throw new Error("expected a heat probe of a point")
  return p
}

/** A heat run's probe over faces. */
const heatRegion = (p: ProbeResult): HeatRegionProbe => {
  if ("at" in p || "vonMises" in p) throw new Error("expected a heat probe over faces")
  return p
}

interface Drawn {
  readonly base64: string
  readonly annotations: {
    readonly legend: { readonly heading: string } | null
    readonly callouts: readonly { readonly text: string }[]
  }
}

describe("drawing a thermal run", () => {
  it("draws temperatures with the legend and the hottest and coldest points", async () => {
    const session = await heatedBar()
    const r = (await answer(session, {
      cmd: "results.render",
      field: "temperature",
      width: 320,
      height: 240,
    })) as Drawn
    expect(r.base64.length).toBeGreaterThan(100)
    expect(r.annotations.legend?.heading).toBe("Temperature (°C)")
    const texts = r.annotations.callouts.map((c) => c.text).join(" | ")
    expect(texts).toMatch(/Max 100(\.0+)? °C/)
    expect(texts).toMatch(/Min 20(\.0+)? °C/)
    const flux = (await answer(session, {
      cmd: "results.render",
      field: "heatFlux",
      width: 320,
      height: 240,
    })) as Drawn
    expect(flux.annotations.legend?.heading).toBe("Heat flux (W/m²)")
  })

  it("refuses a stress plot, naming the fields a thermal study has", async () => {
    const session = await heatedBar()
    const e = await fail(session, { cmd: "results.render", field: "vonMises" })
    expect(e.code).toBe("InvalidCommand")
    expect(e.message).toBe('A thermal study draws "temperature" or "heatFlux", not "vonMises".')
    const shown = await fail(session, { cmd: "view.set", plot: "safetyFactor" })
    expect(shown.code).toBe("InvalidCommand")
    expect(shown.message).toContain('"temperature" or "heatFlux"')
  })

  // A 100 mm steel bar held at 100 °C and 20 °C at its ends conducts in one dimension: 60 °C at
  // its middle, and a flux of k ΔT / L = 50 × 80 / 0.1 = 40,000 W/m² everywhere.
  it("probes temperature and heat flux at a point, over faces and at the hottest spot", async () => {
    const session = await heatedBar()
    const point = heatPoint(await answer(session, { cmd: "results.probe", at: [50, 0, 0] }))
    expect(point.temperature).toBeCloseTo(60, 0)
    expect(point.heatFlux / 40_000).toBeCloseTo(1, 1)
    expect(point.time).toBeNull()
    expect(point.trusted).toBe(true)
    expect(point.units).toEqual({ length: "mm", temperature: "°C", heatFlux: "W/m^2" })
    const face = heatRegion(await answer(session, { cmd: "results.probe", at: plane("-X") }))
    expect(face.temperature.min).toBeCloseTo(100, 3)
    const hottest = heatPoint(await answer(session, { cmd: "results.probe", at: "max" }))
    expect(hottest.temperature).toBeCloseTo(100, 1)
  })
})
