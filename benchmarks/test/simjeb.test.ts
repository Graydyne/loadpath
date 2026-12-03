import { describe, expect, it } from "vitest"
import { couple } from "../src/simjeb.ts"
import { parseDeck, parseField, sample } from "../src/simjeb-data.ts"

// Fixed-width OptiStruct cards in SimJEB's layout (8-character fields, "+" continuations).
const card = (...fields: string[]) =>
  fields.map((f, i) => (i === 0 ? f.padEnd(8) : f.padStart(8))).join("")
const DECK = [
  card("GRID", "1", "", "0.0", "0.0", "0.0"),
  card("GRID", "2", "", "1.0", "0.0", "0.0"),
  card("GRID", "3", "", "0.0", "1.0", "0.0"),
  ...[10, 11, 12, 13].map((g, i) => card("GRID", String(g), "", String(i), "-1.5-1", "4.43-9")),
  card("GRID", "20", "", "-21.0", "-75.0", "44.8"),
  ...[10, 11, 12, 13].map((g, i) => card("RBE2", String(100 + i), String(g), "123456", "1", "2")),
  card("RBE3", "200", "", "20", "123456", "1.0", "123", "1", "2", "3"),
  card("+", "3"),
  card("MAT1", "1", "113800.0", "", "0.342", "4.43-9"),
  card("FORCE", "2", "20", "0", "1.0", "0.0", "0.0", "35585.77"),
  card("FORCE", "3", "20", "0", "1.0", "-37809.9", "0.0", "0.0"),
  card("FORCE", "4", "20", "0", "1.0", "-28276.2", "0.0", "31403.9"),
  card("MOMENT", "5", "20", "0", "1.0", "0.0", "0.0", "564924.2"),
].join("\n")

describe("SimJEB files", () => {
  it("reads couplings, material and the four load cases from an OptiStruct deck", () => {
    const model = parseDeck(7, DECK)
    expect(model.material).toEqual({ E: 113800, nu: 0.342, density: 4.43e-9 })
    expect(model.bolts).toHaveLength(4)
    expect(model.bolts[1]?.centre).toEqual([1, -0.15, 4.43e-9])
    expect(model.bolts[0]?.nodes).toEqual([
      [0, 0, 0],
      [1, 0, 0],
    ])
    expect(model.pin.centre).toEqual([-21, -75, 44.8])
    expect(model.pin.nodes).toHaveLength(3)
    expect(model.loads.dia.force).toEqual([-28276.2, 0, 31403.9])
    expect(model.loads.tor.moment).toEqual([0, 0, 564924.2])
  })

  it("reads the reference field by column name", () => {
    const header =
      "id,surf,x,y,z,ver_xdisp,ver_ydisp,ver_zdisp,ver_magdisp,ver_stress,hor_magdisp,hor_stress,dia_magdisp,dia_stress,tor_magdisp,tor_stress"
    const field = parseField(
      `${header}\n1,1,1,2,3,0,0,0,0.5,100,0.2,50,0.3,60,0.1,20\n2,0,4,5,6,0,0,0,0.7,90,0.1,40,0.2,30,0.05,10\n`,
    )
    expect(field.points).toEqual([
      [1, 2, 3],
      [4, 5, 6],
    ])
    expect(field.surface).toEqual([true, false])
    expect(field.displacement.ver).toEqual([0.5, 0.7])
    expect(field.stress.tor).toEqual([20, 10])
  })

  it("replaces a moment by a couple with the same moment and no net force", () => {
    const centre = [-21, -75, 44.8] as const
    for (const moment of [
      [0, 0, 564924.2],
      [1000, -2000, 300],
    ] as const) {
      const pieces = couple(centre, moment)
      const net = [0, 1, 2].map((k) => pieces.reduce((s, p) => s + (p.force[k] ?? 0), 0))
      const m: [number, number, number] = [0, 0, 0]
      for (const { point, force } of pieces) {
        const r = [0, 1, 2].map((k) => (point[k] ?? 0) - (centre[k] ?? 0))
        m[0] += (r[1] ?? 0) * force[2] - (r[2] ?? 0) * force[1]
        m[1] += (r[2] ?? 0) * force[0] - (r[0] ?? 0) * force[2]
        m[2] += (r[0] ?? 0) * force[1] - (r[1] ?? 0) * force[0]
      }
      for (const k of [0, 1, 2]) {
        expect(net[k]).toBeCloseTo(0, 6)
        expect(m[k]).toBeCloseTo(moment[k] ?? NaN, 3)
      }
    }
  })

  it("samples evenly and deterministically", () => {
    const ids = Array.from({ length: 381 }, (_, i) => i * 2)
    expect(sample(ids, 4)).toEqual([0, 190, 380, 570])
    expect(sample(ids, 4)).toEqual(sample(ids, 4))
  })
})
