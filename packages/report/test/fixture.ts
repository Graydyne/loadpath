import {
  type Author,
  HistoryEntrySchema,
  materialLibrary,
  type StaticSummary,
  FaceIdSchema,
  type RunInfo,
  VersionSchema,
} from "@loadpath/contracts"
import { describeCommand } from "@loadpath/study"
import { Schema } from "effect"
import type { ReportInput, StudyReportInput } from "../src"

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

export const MAYA: Author = { kind: "human", name: "Maya Chen" }
export const CLAUDE: Author = { kind: "agent", name: "Claude" }
export const CODEX: Author = { kind: "agent", name: "Codex" }

const decodeEntry = Schema.decodeUnknownSync(HistoryEntrySchema)

const history = [
  [MAYA, { cmd: "geometry.import", path: "l-bracket.step" }],
  [MAYA, { cmd: "material.assign", material: "al-6061-t6" }],
  [CLAUDE, { cmd: "selection.name", name: "holes.mount", target: "hole1" }],
  [CLAUDE, { cmd: "support.add", kind: "fixed", target: "holes.mount[*]", name: "Bolt holes" }],
  [
    MAYA,
    {
      cmd: "load.add",
      kind: "force",
      target: "face.top",
      value: "500 N",
      direction: "-Z",
      name: "Tab load",
    },
  ],
  [CODEX, { cmd: "mesh.refine", target: "hole1", size: "0.5 mm", name: "Hole refinement" }],
  [MAYA, { cmd: "study.set", targetSafetyFactor: 2, maxDisplacement: "0.5 mm" }],
].map(([author, cmd], i) => {
  const entry = decodeEntry({
    id: `h-${i + 1}`,
    cmd,
    author,
    at: `2026-12-02T14:${String(10 + i * 3).padStart(2, "0")}:00Z`,
  })
  // Studies record what each change did when it is applied; the fixture does the same.
  return { at: entry.at, author: entry.author, text: describeCommand(entry.cmd) }
})

export const material = { ...materialLibrary["al-6061-t6"], createdBy: MAYA }

export const snapshot: StudyReportInput = {
  studyName: "Bracket static",
  partName: "L-bracket",
  geometry: {
    file: "l-bracket.step",
    sha256: "3f2a9c41d0b7e85a6c13f0e2b9d4a7c58e1f6a2b3c4d5e6f708192a3b4c5d6e7",
    createdBy: MAYA,
  },
  material,
  supports: [
    {
      id: "support-1",
      name: "Bolt holes",
      type: "Fixed Geometry",
      description: "Fixed support on the left hole in the base and the right hole in the base.",
      createdBy: CLAUDE,
      suppressed: false,
    },
  ],
  loads: [
    {
      id: "load-1",
      name: "Tab load",
      type: "Force",
      description: "Force 500 N on the top of the base, −Z, spread by area.",
      createdBy: MAYA,
      suppressed: false,
    },
    {
      id: "load-2",
      name: "Side push",
      type: "Force",
      description: "Force 50 N on the +X side of the part, +X.",
      createdBy: CODEX,
      suppressed: true,
    },
  ],
  mesh: {
    description: "Automatic",
    createdBy: null,
    refinements: [
      {
        id: "refine-1",
        name: "Hole refinement",
        type: "Mesh Control",
        description: "Mesh refinement 0.5 mm on the left hole in the base.",
        createdBy: CODEX,
        suppressed: false,
      },
    ],
  },
  settings: { targetSafetyFactor: 2, maxDisplacement: 0.5, createdBy: MAYA },
  history,
  flagged: [],
  file: {
    loadpathVersion: "0.1.0",
    studyFileSha256: "9b8e7d6c5b4a39281706f5e4d3c2b1a09f8e7d6c5b4a39281706f5e4d3c2b1a0",
  },
}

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

/** 1×1 transparent PNG. */
export const TINY_PNG = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  ),
  (c) => c.charCodeAt(0),
)

export const input = (over: Partial<ReportInput> = {}): ReportInput => ({
  snapshot,
  summary,
  images: { vonMises: TINY_PNG, displacement: TINY_PNG, setup: TINY_PNG },
  generatedAt: "2026-12-02T15:04:00Z",
  notes: [],
  company: null,
  ...over,
})
