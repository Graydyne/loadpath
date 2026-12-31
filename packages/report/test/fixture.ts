import { type Author, HistoryEntrySchema, materialLibrary } from "@loadpath/contracts"
import { describeCommand } from "@loadpath/study"
import { summary } from "../../contracts/test/summary-fixture"
import { Schema } from "effect"
import type { ReportInput, StudyReportInput } from "../src"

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

export { summary }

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
