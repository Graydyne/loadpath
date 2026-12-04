import {
  type AgentsState,
  type Box,
  type GeometrySnapshot,
  type HistorySnapshot,
  type ItemSnapshot,
  type ResultsSnapshot,
  type RunSnapshot,
  type SelectionSnapshot,
  type SessionId,
  type StudySnapshot,
  type TessellationRef,
  encodeCommand,
} from "@loadpath/contracts"
import { checkStudy } from "./checks"
import { describeEntry, describeItem, itemLabel, nextItemLabel } from "./describe"
import {
  type Item,
  type NamedSet,
  type Recorded,
  type Study,
  loadedGeometry,
  targetFaces,
} from "./model"

/*
 * Builds the StudySnapshot from a Study. Its shape and schema live in @loadpath/contracts
 * (snapshot.ts); this is the one builder, used by the server and by any in-browser session, so
 * they cannot drift. Pure and browser-safe.
 */

export const historySnapshot = (entry: Recorded): HistorySnapshot => ({
  id: entry.id,
  at: entry.at,
  author: entry.author,
  change: entry.sentence,
  sentence: describeEntry(entry),
  cmd: encodeCommand(entry.cmd),
})

export const itemSnapshot = (study: Study, item: Item): ItemSnapshot => ({
  id: item.id,
  kind: item.kind,
  type: item.kind === "refine" ? "refine" : item.command.kind,
  name: item.command.name ?? null,
  label: itemLabel(item),
  sentence: describeItem(item, loadedGeometry(study)),
  suppressed: item.suppressed,
  createdBy: item.createdBy,
  faces: item.target === null ? [] : [...targetFaces(item.target)],
  status: item.target === null ? null : item.target.status,
  command: encodeCommand(item.command),
})

export const selectionSnapshot = (set: NamedSet): SelectionSnapshot => ({
  name: set.name,
  createdBy: set.createdBy,
  status: set.target.status,
  members: set.target.members.map((m) => ({ label: m.label, faces: m.faces.map((f) => f.id) })),
})

const overallBox = (boxes: readonly Box[]): Box => ({
  min: [
    Math.min(...boxes.map((b) => b.min[0])),
    Math.min(...boxes.map((b) => b.min[1])),
    Math.min(...boxes.map((b) => b.min[2])),
  ],
  max: [
    Math.max(...boxes.map((b) => b.max[0])),
    Math.max(...boxes.map((b) => b.max[1])),
    Math.max(...boxes.map((b) => b.max[2])),
  ],
})

/** What the snapshot needs besides the study: session state the study does not hold. */
export interface SnapshotParts {
  readonly session: SessionId
  readonly version: number
  readonly revision: number
  readonly savedRevision: number | null
  readonly study: Study
  readonly file: string | null
  readonly tessellation: TessellationRef | null
  readonly canUndo: boolean
  readonly canRedo: boolean
  readonly run: RunSnapshot
  readonly results: ResultsSnapshot | null
  readonly lastGlobalSize: number | null
  readonly sweepLimit: number
  readonly agents: AgentsState
}

export const buildSnapshot = (parts: SnapshotParts): StudySnapshot => {
  const { study } = parts
  const g = study.geometry
  const geometry: GeometrySnapshot =
    g.status === "none"
      ? { status: "none" }
      : g.status === "detached"
        ? { status: "detached", path: g.source.path }
        : {
            status: "loaded",
            path: g.source.path,
            sha256: g.source.sha256,
            bbox: overallBox(g.geometry.index.bodies.map((b) => b.bbox)),
            bodies: g.geometry.index.bodies.map((b) => ({
              id: b.id,
              volume: b.volume,
              bbox: b.bbox,
            })),
            faces: g.geometry.index.faces,
            edges: g.geometry.index.edges,
            features: g.geometry.features,
            ...(g.geometry.index.report === undefined
              ? {}
              : { importReport: g.geometry.index.report }),
            tessellation: parts.tessellation,
          }
  const material = study.material
  return {
    session: parts.session,
    version: parts.version,
    revision: parts.revision,
    savedRevision: parts.savedRevision,
    name: study.name,
    file: parts.file,
    geometry,
    selections: study.selections.map(selectionSnapshot),
    material:
      material === null
        ? null
        : {
            id: material.id,
            name: material.properties.name,
            E: material.properties.E,
            nu: material.properties.nu,
            density: material.properties.density,
            yield: material.properties.yield,
            printed: material.properties.printed,
            createdBy: material.createdBy,
          },
    items: study.items.map((item) => itemSnapshot(study, item)),
    mesh: {
      size: study.mesh.size.preset ?? study.mesh.size.size.text,
      lastGlobalSize: parts.lastGlobalSize,
    },
    analysis: study.analysis,
    problems: checkStudy(study),
    history: study.history.map(historySnapshot),
    canUndo: parts.canUndo,
    canRedo: parts.canRedo,
    run: parts.run,
    results: parts.results,
    sweepLimit: parts.sweepLimit,
    nextLabels: {
      support: {
        fixed: nextItemLabel(study, { kind: "support", type: "fixed" }),
        sliding: nextItemLabel(study, { kind: "support", type: "sliding" }),
        pinned: nextItemLabel(study, { kind: "support", type: "pinned" }),
      },
      load: {
        force: nextItemLabel(study, { kind: "load", type: "force" }),
        pressure: nextItemLabel(study, { kind: "load", type: "pressure" }),
        gravity: nextItemLabel(study, { kind: "load", type: "gravity" }),
        bearing: nextItemLabel(study, { kind: "load", type: "bearing" }),
        remote: nextItemLabel(study, { kind: "load", type: "remote" }),
      },
      refine: nextItemLabel(study, { kind: "refine" }),
    },
    agents: parts.agents,
  }
}
