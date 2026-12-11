import { BodyIdSchema, materialLibrary } from "@loadpath/contracts"
import { type VolumeMesh, oneBody } from "@loadpath/mesher-gmsh"
import { describe, expect, it } from "vitest"
import { judgeNonlinear, nodeMaterials } from "../src/pipeline/nonlinear.ts"

/*
 * The plastic strain a run is judged against (PRD H10): with no limit of its own, each material
 * is held to the lower of 5% and half its cited elongation, and the place furthest past its own
 * limit governs. The verdict and the notes say where the limit came from.
 */

const corners = (...c: readonly (readonly number[])[]) => c.flat()

// Two unit tetrahedra apart: element 0 (nodes 0–3) and element 1 (nodes 4–7). Midside nodes
// repeat a corner: only the corners are read.
const mesh: VolumeMesh = {
  nodes: Float64Array.from([
    ...corners([0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]),
    ...corners([5, 0, 0], [6, 0, 0], [5, 1, 0], [5, 0, 1]),
  ]),
  elements: Uint32Array.of(0, 1, 2, 3, 0, 0, 0, 0, 0, 0, 4, 5, 6, 7, 4, 4, 4, 4, 4, 4),
  faceNodeSets: {},
  faceElementFaces: {},
  surfaceTriangles: Uint32Array.of(0, 1, 2, 0, 1, 3, 4, 5, 6, 4, 5, 7),
  bodies: oneBody(BodyIdSchema.make("b1"), 2),
}

const aluminium = materialLibrary["al-7075-t6"]
const steel = materialLibrary["steel-a36"]

/** 3.8% in the aluminium (limit 4%), 4.5% in the steel (limit 5%): the aluminium is nearer its limit. */
const peeq = Float64Array.of(0.038, 0.03, 0.03, 0.03, 0.045, 0.04, 0.04, 0.04)

const judge = (limit: number | null) =>
  judgeNonlinear({
    options: { plasticity: true, largeDeformation: false, unload: false },
    mesh,
    result: { nonlinear: { steps: [], plasticStrain: peeq, unloaded: null } },
    trusted: new Uint8Array(8).fill(1),
    limit,
    material: nodeMaterials(mesh, (e) => (e === 0 ? aluminium : steel), limit),
    increments: null,
    region: (p) => (p[0] < 3 ? "the aluminium lug" : "the steel plate"),
  })

describe("a plastic run's limit", () => {
  it("judges each material against its own default, the one nearest its limit governing", () => {
    const { block, verdict, notes } = judge(null)
    expect(verdict?.peak).toEqual({ value: 0.038, region: "the aluminium lug" })
    expect(verdict?.limit).toMatchObject({ from: "elongation", material: aluminium.name })
    expect(verdict?.limit.value).toBeCloseTo(0.04, 12)
    expect(block.plasticStrain?.limit).toEqual(verdict?.limit)
    expect(notes.join(" ")).toContain(
      "half the 8% elongation at break of Aluminium 7075-T6 (sheet) (MIL-HDBK-5J (2003), Table 3.7.6.0(b1)",
    )
  })

  it("says plastic results on the library's typical curve are typical behaviour", () => {
    const { notes } = judge(null)
    expect(notes.join(" ")).toContain(
      "Aluminium 7075-T6 (sheet) yields on MIL-HDBK-5J's typical stress-strain curve, not a design minimum: these plastic results are typical behaviour, not a design allowable.",
    )
  })

  it("holds both materials to the study's own limit when it sets one", () => {
    const { verdict, notes } = judge(0.06)
    expect(verdict?.peak).toEqual({ value: 0.045, region: "the steel plate" })
    expect(verdict?.limit).toEqual({ from: "study", value: 0.06 })
    expect(notes.join(" ")).not.toContain("elongation")
  })
})
