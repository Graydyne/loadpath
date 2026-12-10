import {
  BodyHandleSchema,
  BodyIdSchema,
  FaceIdSchema,
  type FaceInfo,
  fingerprintOf,
} from "@loadpath/contracts"
import { loadGeometry } from "@loadpath/study"
import { describe, expect, it } from "vitest"
import {
  type HotSpot,
  planCheck,
  refinementNodes,
  withoutWeakest,
} from "../src/pipeline/singularity.ts"

/*
 * The singularity check refines each hot spot's face to half the element size there, within
 * RESOLVE_NODE_FACTOR x the first mesh's nodes. Its cost estimate must follow the element size the
 * mesh has at the spot, not the global size: an automatic mesh of a thin-walled bracket has a
 * 5.6 mm global size but 1-2 mm elements along its walls and fillets (curvature sizing, refined
 * holes), and an estimate from the global size called every spot too expensive to check (SimJEB
 * bracket 185: no spot checked).
 */

const face = (id: string, area: number): FaceInfo => {
  const draft = {
    kind: "plane",
    id: FaceIdSchema.make(id),
    area,
    centroid: [0, 0, 0],
    normal: [0, 0, 1],
    bbox: { min: [0, 0, 0], max: [1, 1, 0] },
    adjacent: [],
  } as const
  return { ...draft, fingerprint: fingerprintOf(draft) }
}

const geometry = loadGeometry({
  source: { kind: "step", path: "part.step", sha256: "", units: "mm" },
  bodies: [
    {
      id: BodyIdSchema.make("b1"),
      handle: BodyHandleSchema.make("body1"),
      name: null,
      centroid: [0, 0, 0],
      volume: 256_691,
      bbox: { min: [0, 0, 0], max: [200, 80, 60] },
      faces: [FaceIdSchema.make("f1"), FaceIdSchema.make("f2")],
    },
  ],
  faces: [face("f1", 1000), face("f2", 1000)],
  edges: [],
  interfaces: [],
})

const spot = (localSize: number, vonMises = 100, on = "f1"): HotSpot => ({
  at: [0, 0, 0],
  vonMises,
  localSize,
  faces: [FaceIdSchema.make(on)],
  cause: null,
})

describe("the singularity check's node budget", () => {
  it("checks a spot whose refinement adds a fraction of a fine first mesh", () => {
    // 233k nodes, 1.5 mm elements at the spot: refining 1000 mm² to 0.75 mm adds about 19k.
    const check = planCheck(
      { globalSize: 5.6, refinements: [], patches: [] },
      [spot(1.5)],
      { nodes: 233_214, density: 19 },
      geometry,
    )
    expect(check.checked).toHaveLength(1)
  })

  it("leaves out a spot whose refinement would more than double the first mesh", () => {
    const check = planCheck(
      { globalSize: 5.6, refinements: [], patches: [] },
      [spot(1.5)],
      { nodes: 15_000, density: 19 },
      geometry,
    )
    expect(check.unchecked).toHaveLength(1)
  })
})

/*
 * A symmetric part has hot spots in mirror-image pairs that read a few percent apart, and which
 * reads higher is mesh noise: the L-bracket's two bolt holes read 91.9 and 88.4 MPa on macOS and
 * 92.66 and 92.65 on Linux. A budget that fits one of a pair but not both checked whichever the
 * mesh read higher, so the refined mesh, and the safety factor read on it, depended on the mesh's
 * rounding (4.4434 on macOS, 4.3785 on Linux). Tied spots share one fate.
 */
describe("the node budget with two tied spots", () => {
  const plan = { globalSize: 5.6, refinements: [], patches: [] }
  const oneFace = refinementNodes({ area: 1000, perimeter: 0 }, 1.5, 19)
  /** A first mesh whose budget fits one face's refinement but not two. */
  const first = { nodes: 1.5 * oneFace, density: 19 }
  const checkedFaces = (higher: string, lower: string) =>
    planCheck(plan, [spot(1.5, 100, higher), spot(1.5, 99, lower)], first, geometry)
      .checked.flatMap((s) => s.faces)
      .toSorted()

  it("checks the same faces whichever of the pair the mesh read higher", () => {
    expect(checkedFaces("f1", "f2")).toEqual(checkedFaces("f2", "f1"))
  })

  it("does not tie a clearly lower spot to the pair", () => {
    const check = planCheck(plan, [spot(1.5, 100, "f1"), spot(1.5, 60, "f2")], first, geometry)
    expect(check.checked.map((s) => s.vonMises)).toEqual([100])
  })

  it("drops a tied pair whole when the refined mesh comes out too big", () => {
    const roomy = { nodes: 10 * oneFace, density: 19 }
    const check = planCheck(plan, [spot(1.5, 100, "f1"), spot(1.5, 99, "f2")], roomy, geometry)
    expect(check.checked).toHaveLength(2)
    expect(withoutWeakest(plan, check).checked).toEqual([])
  })
})
