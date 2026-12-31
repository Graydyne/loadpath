import {
  FaceIdSchema,
  materialLibrary,
  type RunInfo,
  type StaticSummary,
  VersionSchema,
} from "../src"

/* One solved static run. It lives in the lowest package, so the tests of every package can use it. */

const TEST_RUN: RunInfo = {
  toolchain: {
    loadpath: VersionSchema.make("0.0.0"),
    ccx: VersionSchema.make("2.24"),
    linearSolver: "pastix",
    gmsh: VersionSchema.make("4.15.2"),
    occ: VersionSchema.make("8.0.2"),
    elementType: "C3D10",
    meshSize: 2,
  },
  change: null,
}

const material = materialLibrary["al-6061-t6"]

export const summary: StaticSummary = {
  analysis: "static",
  status: "warning",
  verdict: {
    outcome: "fails",
    headline: "Fails: safety factor 1.42 against a target of 2.",
    detail: "Weakest at the inside corner between the base and the upright.",
    pass: false,
    motion: { kind: "small", share: 0.001 },
    missed: ["targetSafetyFactor"],
    notes: ["Add a fillet of at least 3 mm at the inside corner in SolidCraft."],
  },
  quality: {
    badge: "amber",
    checks: [
      {
        id: "rigidBody",
        status: "pass",
        message: "The part is held in all six rigid-body directions.",
      },
      {
        id: "equilibrium",
        status: "pass",
        message: "Reactions balance the applied loads within 0.02%.",
        value: 0.02,
      },
      {
        id: "mesh",
        status: "pass",
        message: "29877 elements, 0.0001% poorly shaped (limit 1%), minimum quality 0.41.",
        value: 0.0001,
      },
      {
        id: "singularity",
        status: "warn",
        message:
          "1 stress singularity excluded from the peak: the sharp edge by the right hole in the base (+38%).",
      },
      {
        id: "convergence",
        status: "pass",
        message: "Peak stress changed 2.1% between the two mesh sizes.",
      },
    ],
  },
  peaks: {
    governing: {
      at: [8, 20, 8],
      region: "the inside corner between the base and the upright",
      faces: [FaceIdSchema.make("f1")],
    },
    vonMises: {
      value: 194.3,
      unit: "MPa",
      trusted: true,
      min: { value: 0.8, at: [60, 4, 2], region: "Far end of the base" },
    },
    displacement: {
      value: 0.181,
      unit: "mm",
      at: [4, 20, 60],
      region: "the top of the upright",
      min: { value: 0, at: [0, 0, 0], region: "Bolt holes" },
    },
    safetyFactor: { min: 1.42, target: 2, belowTarget: 0.031 },
  },
  reactions: [
    { itemId: "support-1", name: "Bolt holes", force: [0.4, -0.2, 500.1], magnitude: 500.1 },
  ],
  appliedTotal: [0, 0, -500],
  mesh: { nodes: 48213, elements: 29877, size: 2 },
  run: TEST_RUN,
  singularities: [
    {
      at: [30, 34, 8],
      region: "the sharp edge by the right hole in the base",
      growthPct: 38,
      stress: { first: 118, refined: 162.8 },
      why: "A sharp edge has no finite stress, so the peak there grows with every refinement.",
      advice:
        "Its real stress depends on the corner radius: add a fillet in SolidCraft to get a meaningful value.",
    },
  ],
  limits: { yield: material.yield, maxDisplacement: { value: 0.5, text: "0.5 mm" } },
  units: { length: "mm", force: "N", stress: "MPa" },
}
