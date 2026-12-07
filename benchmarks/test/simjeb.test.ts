import { describe, expect, it } from "vitest"
import { SIMJEB_END, SIMJEB_START, simjebBlock, withSimjebBlock } from "../src/report.ts"
import { couple, couplingFaces, voteFaces } from "../src/simjeb.ts"
import { stage, verdict } from "../src/simjeb-report.ts"
import type { LoadCaseResult, LoadpathCase } from "../src/simjeb.ts"
import { parseDeck, parseField, sample } from "../src/simjeb-data.ts"

// Fixed-width OptiStruct cards in SimJEB's layout (8-character fields, "+" continuations).
const card = (...fields: string[]) =>
  fields.map((f, i) => (i === 0 ? f.padEnd(8) : f.padStart(8))).join("")
const DECK = [
  card("GRID", "1", "", "0.0", "0.0", "0.0"),
  card("GRID", "2", "", "1.0", "0.0", "0.0"),
  card("GRID", "3", "", "0.0", "1.0", "0.0"),
  // A node whose id equals the RBE3's DOF code (123): it must not join the coupling.
  card("GRID", "123", "", "9.0", "9.0", "9.0"),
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
    expect(model.pin.ids).toEqual([1, 2, 3])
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

  it("picks coupled faces only from nodes that touch exactly one face", () => {
    const hole = { faces: ["f7"], distance: 0 }
    const rim = [hole, { faces: ["f8"], distance: 0 }] // a node on the hole's edge: a tie
    const far = { faces: ["f9"], distance: 3 }
    expect(voteFaces([[hole, far], [hole], rim, rim, rim])).toEqual(["f7"])
    // A single vote is not enough; freeform faces measured to their bounding box all tie.
    expect(voteFaces([[{ faces: ["f2"], distance: 0 }], rim, rim])).toEqual([])
  })
})

describe("SimJEB report", () => {
  it("names the stage a bracket stopped at", () => {
    expect(stage("geometry.import: HelperTimeout: did not finish")).toBe("import")
    expect(stage("study.run: MeshFailed: periodic surface 106")).toBe("mesh")
    expect(stage("study.run: SolverFailed: zero pivot")).toBe("solve")
    expect(stage("could not find the coupled faces in the STEP file")).toBe("set-up")
    expect(stage("not run, ver did not mesh: study.run: MeshTimeout: 900 s")).toBe("mesh")
  })

  it("keeps the SimJEB block when the suite rewrites the report", () => {
    const block = `${SIMJEB_START}\nSimJEB table\n${SIMJEB_END}`
    const old = `# Report\n\nold tables\n\n${block}\n`
    const rewritten = withSimjebBlock("# Report\n\nnew tables\n", simjebBlock(old))
    expect(rewritten).toContain("new tables")
    expect(rewritten).toContain("SimJEB table")
    expect(withSimjebBlock(rewritten, `${SIMJEB_START}\nnewer\n${SIMJEB_END}`)).not.toContain(
      "SimJEB table",
    )
  })
})

const ran = (displacement: number, median: number, hotspot: number): LoadpathCase => ({
  ran: true,
  displacement,
  vonMises: 900,
  stress: {
    rough: 5,
    probed: 60,
    trusted: 40,
    median,
    p90: median * 2,
    hotspot: { loadpath: 1000 * (1 + hotspot), reference: 1000, error: hotspot },
  },
  convergence: { status: "pass", growthPct: 1.2 },
  seconds: 50,
})
const result = (peaks: LoadCaseResult["peaks"], loadpath: LoadpathCase): LoadCaseResult => ({
  key: "ver",
  peaks,
  loadpath,
})
describe("judging a SimJEB load case", () => {
  // OptiStruct's linear tetrahedra 12 % stiffer than the C3D10 reference, as on bracket 65.
  const peaks = { optistruct: 1.8259, c3d4: 1.8259, c3d10: 2.0503 }

  it("judges against the C3D10 reference, not OptiStruct", () => {
    expect(verdict(result(peaks, ran(2.043, 0.03, 0.06)))).toBe("agrees")
    expect(verdict(result(peaks, ran(1.8259, 0.03, 0.06)))).toBe("differs")
  })

  it("needs displacement within 2 %, stress within 5 % median and 10 % at the hotspot", () => {
    expect(verdict(result(peaks, ran(2.0503 * 1.025, 0.03, 0.06)))).toBe("differs")
    expect(verdict(result(peaks, ran(2.0503, 0.06, 0.06)))).toBe("differs")
    expect(verdict(result(peaks, ran(2.0503, 0.03, -0.11)))).toBe("differs")
  })

  it("refuses to judge when C3D4 does not reproduce OptiStruct's boundary conditions", () => {
    expect(verdict(result({ ...peaks, c3d4: 1.8259 * 1.01 }, ran(2.0503, 0, 0)))).toBe(
      "boundary conditions differ",
    )
  })

  it("says the reference is missing, not that the boundary conditions differ, before C3D4 ran", () => {
    // Bracket 379 run with --part loadpath before its references were solved.
    const unsolved = { optistruct: 1.6023, c3d4: null, c3d10: null }
    expect(verdict(result(unsolved, ran(1.767, 0, 0)))).toBe("no reference")
  })

  it("without a C3D10 reference, judges Loadpath against its own finer mesh", () => {
    const noReference = { ...peaks, c3d10: null }
    const coarse = result(noReference, ran(2.03, 0, 0))
    expect(verdict(coarse, result(noReference, ran(2.04, 0, 0)))).toBe("converged")
    expect(verdict(coarse, result(noReference, ran(2.1, 0, 0)))).toBe("not converged")
    // No finer run: its own convergence check decides.
    expect(verdict(coarse)).toBe("converged")
    const drifting: LoadpathCase = {
      ...ran(2.03, 0, 0),
      convergence: { status: "warn", growthPct: 9 },
    } as LoadpathCase
    expect(verdict(result(noReference, drifting))).toBe("not converged")
  })

  it("tells a harness error apart from a Loadpath failure in the run log", () => {
    const unreadable: LoadpathCase = {
      ran: false,
      stoppedBy: "harness",
      failure: "study.run answered an unexpected value",
      seconds: 37,
    }
    expect(verdict(result(peaks, unreadable))).toBe("harness error")
  })

  it("reports a load case Loadpath could not run as not run", () => {
    const failed: LoadpathCase = {
      ran: false,
      stoppedBy: "loadpath",
      failure: "study.run: MeshTimeout",
      seconds: 120,
    }
    expect(verdict(result(peaks, failed))).toBe("not run")
  })
})

/** A part without cylinder faces: the cylinder query is refused, any face answers. */
const noCylinders = async (command: object) => {
  const query = (command as { query: { kind: string } }).query
  if (query.kind === "cylinder") {
    throw new Error("geometry.query: SelectorUnresolved: The geometry has no cylinder faces.")
  }
  return { matches: [{ faces: ["f7"], distance: 0.01 }] }
}
/** A part without cylinders whose faces all touch every node (bounding-box distances). */
const ambiguous = async (command: object) => {
  if ((command as { query: { kind: string } }).query.kind === "cylinder") {
    throw new Error("geometry.query: SelectorUnresolved: The geometry has no cylinder faces.")
  }
  return {
    matches: [
      { faces: ["f1"], distance: 0 },
      { faces: ["f2"], distance: 0 },
    ],
  }
}

describe("finding a coupling's faces", () => {
  it("falls back to any face when the part has no cylinders", async () => {
    const faces = await couplingFaces(noCylinders, {
      centre: [0, 0, 0],
      ids: [1, 2, 3],
      nodes: [
        [1, 0, 0],
        [0, 1, 0],
        [-1, 0, 0],
      ],
    })
    expect(faces).toEqual({ ok: true, faces: ["f7"] })
  })

  it("says why when the holes are freeform faces measured only to their bounding boxes", async () => {
    const found = await couplingFaces(ambiguous, {
      centre: [0, 0, 0],
      ids: [1, 2],
      nodes: [
        [1, 0, 0],
        [0, 1, 0],
      ],
    })
    expect(found).toEqual({
      ok: false,
      reason:
        "the part has no cylinder faces, and geometry.query measures freeform faces only to their bounding boxes, so the hole cannot be told from its neighbours",
    })
  })
})
