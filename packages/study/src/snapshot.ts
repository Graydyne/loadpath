import {
  type AgentsState,
  type Box,
  type GeometrySnapshot,
  type HistoryEntry,
  type HistorySnapshot,
  type ItemSnapshot,
  type ResultsSnapshot,
  type RunSnapshot,
  type StudySnapshot,
  type TessellationRef,
  encodeCommand,
} from "@loadpath/contracts"
import { checkStudy } from "./checks"
import { describeEntry, describeItem, itemLabel, nextItemLabel } from "./describe"
import { type Item, type Study, allItems, loadedGeometry, targetFaces } from "./model"

/*
 * Builds the StudySnapshot from a Study. Its shape and schema live in @loadpath/contracts
 * (snapshot.ts); this is the one builder, used by the server and by any in-browser session, so
 * they cannot drift. Pure and browser-safe.
 */

export const historySnapshot = (entry: HistoryEntry): HistorySnapshot => ({
  id: entry.id,
  at: entry.at,
  author: entry.author,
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
  readonly version: number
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
            tessellation: parts.tessellation,
          }
  const material = study.material
  return {
    version: parts.version,
    name: study.name,
    file: parts.file,
    geometry,
    selections: study.selections.map((s) => ({
      name: s.name,
      createdBy: s.createdBy,
      status: s.target.status,
      members: s.target.members.map((m) => ({ label: m.label, faces: m.faces.map((f) => f.id) })),
    })),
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
    items: allItems(study).map((item) => itemSnapshot(study, item)),
    mesh: {
      size: study.mesh.size.preset ?? study.mesh.size.size.text,
      lastGlobalSize: parts.lastGlobalSize,
    },
    criteria: {
      targetSafetyFactor: study.criteria.targetSafetyFactor,
      maxDisplacement:
        study.criteria.maxDisplacement === null
          ? null
          : {
              value: study.criteria.maxDisplacement.value,
              text: study.criteria.maxDisplacement.text,
            },
    },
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
