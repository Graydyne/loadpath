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

const spot = (
  localSize: number,
  vonMises = 100,
  on = "f1",
  at: readonly [number, number, number] = [0, 0, 0],
): HotSpot => ({
  at,
  vonMises,
  localSize,
  faces: [FaceIdSchema.make(on)],
  cause: null,
})

/** A ball where the verdict is read, on face f1, with elements of `size` (mm). */
const readOutBall = (vonMises: number, size: number, radius = 1): HotSpot => ({
  ...spot(1, vonMises),
  ball: radius,
  size,
})

/** The balls a check refines. */
const ballsOf = (check: { readonly checked: readonly HotSpot[] }) =>
  check.checked.filter((s) => s.ball !== undefined)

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
 * rounding (4.4434 on macOS, 4.3785 on Linux). A tie is checked whole, or broken by where its
 * spots are, never by which the mesh read higher.
 */
describe("the node budget with two tied spots", () => {
  const plan = { globalSize: 5.6, refinements: [], patches: [] }
  const oneFace = refinementNodes({ area: 1000, perimeter: 0 }, 1.5, 19)
  /** A first mesh whose budget fits one face's refinement but not two. */
  const first = { nodes: 1.5 * oneFace, density: 19 }
  /** The pair are mirror images: f1 at x = −10, f2 at x = +10. */
  const place = { f1: [-10, 0, 0], f2: [10, 0, 0] } as const
  const checkedFaces = (higher: "f1" | "f2", lower: "f1" | "f2") =>
    planCheck(
      plan,
      [spot(1.5, 100, higher, place[higher]), spot(1.5, 99, lower, place[lower])],
      first,
      geometry,
    ).checked.flatMap((s) => s.faces)

  it("checks the same faces whichever of the pair the mesh read higher", () => {
    expect(checkedFaces("f1", "f2")).toEqual(checkedFaces("f2", "f1"))
    expect(checkedFaces("f1", "f2")).toHaveLength(1)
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

describe("the node budget with the places the verdict is read", () => {
  const plan = { globalSize: 5.6, refinements: [], patches: [] }
  const oneFace = refinementNodes({ area: 1000, perimeter: 0 }, 1.5, 19)
  const first = { nodes: 1.5 * oneFace, density: 19 }
  /** Balls where the verdict is read, on no face, each far too big for the budget. */
  const huge = [100, 99].map((v) => ({ ...readOutBall(v, 0.75, 50), faces: [] }))

  // A bar pulled from a fixed root is near-uniform: the places the verdict may be read cover its
  // whole surface and tie its root edge, which stands 2% above the rest and must still be checked.
  it("checks a hot spot that ties balls which do not fit", () => {
    const check = planCheck(plan, [spot(1.5, 102), ...huge], first, geometry)
    expect(check.checked.map((s) => s.vonMises)).toEqual([102])
  })
})

describe("a place the verdict is read, on a face a feature spot refines", () => {
  const plan = { globalSize: 5.6, refinements: [], patches: [] }
  const roomy = { nodes: 1_000_000, density: 19 }
  const cause = {
    kind: "supportBoundary",
    face: FaceIdSchema.make("f1"),
    support: "sliding",
  } as const
  /** A feature spot refining face f1 to half of `localSize`. */
  const feature = (localSize: number): HotSpot => ({ ...spot(localSize, 100), cause })
  const ballsWith = (featureSize: number, ballSize: number) =>
    ballsOf(planCheck(plan, [feature(featureSize), readOutBall(99, ballSize)], roomy, geometry))

  // A plate's hole, refined to 0.22 mm for its edge spot: a ball there adds only a change of size
  // around the point a benchmark probes, so the error estimate there stopped falling with the mesh.
  it("leaves the ball out where the face is already as fine", () => {
    expect(ballsWith(0.44, 0.22)).toEqual([])
  })

  // The L-bracket's top face, refined to 1.3 mm for a smooth spot, "covered" its trusted peak and
  // left it read on elements more than twice the size the check promises.
  it("keeps the ball where the face is refined more coarsely", () => {
    expect(ballsWith(2.6, 0.5)).toHaveLength(1)
  })
})

/*
 * The estimate can pass a mesh that comes out too big. The bar pulled from a fixed root then lost
 * the check of its root, which has no finite stress, with the load's edge it was tied to: nothing
 * was checked, and the safety factor was read at the root.
 */
describe("tied edges whose refined mesh comes out too big", () => {
  const plan = { globalSize: 5.6, refinements: [], patches: [] }
  const roomy = { nodes: 1_000_000, density: 19 }
  const loaded: HotSpot = {
    ...spot(1.5, 100, "f1", [-10, 0, 0]),
    cause: { kind: "loadBoundary", face: FaceIdSchema.make("f1") },
  }
  const fixed: HotSpot = {
    ...spot(1.5, 99, "f2", [10, 0, 0]),
    cause: { kind: "supportBoundary", face: FaceIdSchema.make("f2"), support: "fixed" },
  }
  const roller: HotSpot = {
    ...spot(1.5, 100, "f1", [0, 0, 0]),
    cause: { kind: "supportBoundary", face: FaceIdSchema.make("f1"), support: "sliding" },
  }

  it("gives up one edge at a time, the fixed support's last", () => {
    const all = planCheck(plan, [loaded, roller, fixed], roomy, geometry)
    const fewer = withoutWeakest(plan, all)
    expect(fewer.checked).toEqual([loaded, fixed])
    expect(fewer.unchecked).toEqual([roller])
    const fewest = withoutWeakest(plan, fewer)
    expect(fewest.checked).toEqual([fixed])
    expect(fewest.unchecked).toEqual([loaded, roller])
    expect(withoutWeakest(plan, fewest).checked).toEqual([])
  })

  it("checks the fixed support's edge first when only one fits", () => {
    const oneFace = refinementNodes({ area: 1000, perimeter: 0 }, 1.5, 19)
    const first = { nodes: 1.5 * oneFace, density: 19 }
    expect(planCheck(plan, [loaded, fixed], first, geometry).checked).toEqual([fixed])
  })
})
