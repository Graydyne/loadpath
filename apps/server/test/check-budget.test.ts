import {
  BodyHandleSchema,
  BodyIdSchema,
  FaceIdSchema,
  type FaceInfo,
  fingerprintOf,
} from "@loadpath/contracts"
import { loadGeometry } from "@loadpath/study"
import { describe, expect, it } from "vitest"
import { type HotSpot, planCheck } from "../src/pipeline/singularity.ts"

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
      faces: [FaceIdSchema.make("f1")],
    },
  ],
  faces: [face("f1", 1000)],
  edges: [],
  interfaces: [],
})

const spot = (localSize: number): HotSpot => ({
  at: [0, 0, 0],
  vonMises: 100,
  localSize,
  faces: [FaceIdSchema.make("f1")],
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
