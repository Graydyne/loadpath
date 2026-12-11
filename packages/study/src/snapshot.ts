import {
  LOAD_KINDS,
  SUPPORT_KINDS,
  CONTACT_KIND,
  CONTACT_KINDS,
  type AgentFolders,
  type AgentsState,
  type ConnectionView,
  type Box,
  type GeometrySnapshot,
  type HistorySnapshot,
  type ItemSnapshot,
  type ProposalSnapshot,
  type ResultsSnapshot,
  type Vec3,
  type RunSnapshot,
  type SelectionSnapshot,
  type SessionId,
  type StandardsSnapshot,
  type StudySnapshot,
  type TargetReview,
  type TessellationRef,
  encodeCommand,
  interfaceDistance,
  type MeshPreviewSnapshot,
} from "@loadpath/contracts"
import { Result } from "effect"
import { bodyMaterials } from "./bodies"
import { bodyWords } from "./body-words"
import { byKind } from "./by-kind"
import { checkStudy } from "./checks"
import { connectionsOf, handleOf, kindFits } from "./connections"
import { meshKey } from "./mesh-key"
import { standardsProblems } from "./standards"
import { loadDirection } from "./direction"
import {
  describeEntry,
  describeItem,
  itemLabel,
  itemWords,
  nextItemLabel,
  wordsContext,
} from "./describe"
import type { FollowContext } from "./markup-anchor"
import { type MarkupBook, markupSnapshots } from "./markups"
import {
  type Item,
  type NamedSet,
  type Recorded,
  type Study,
  type Target,
  loadedGeometry,
  targetFaces,
} from "./model"

/*
 * Builds the StudySnapshot from a Study. Its shape and schema live in @loadpath/contracts
 * (snapshot.ts); this is the one builder, used by the server and by any in-browser session, so
 * they cannot drift. Pure and browser-safe.
 */

/** What the confirm panel shows for an unsettled target. */
const reviewOf = (target: Target): TargetReview => {
  switch (target.status) {
    case "ok":
      return null
    case "lost":
      return { was: target.was, candidates: [] }
    case "needs-confirmation":
      return { was: target.was, candidates: target.candidates }
  }
}

export const historySnapshot = (entry: Recorded): HistorySnapshot => ({
  id: entry.id,
  at: entry.at,
  author: entry.author,
  change: entry.sentence,
  sentence: describeEntry(entry),
  cmd: encodeCommand(entry.cmd),
  ...(entry.approvedBy === undefined ? {} : { approvedBy: entry.approvedBy }),
})

export const itemSnapshot = (study: Study, item: Item): ItemSnapshot => ({
  id: item.id,
  kind: item.kind,
  type: "kind" in item.command ? item.command.kind : item.kind,
  name: item.command.name ?? null,
  label: itemLabel(item),
  sentence: describeItem(item, loadedGeometry(study)),
  plain: itemWords(item, wordsContext(study)).sentence,
  suppressed: item.suppressed,
  createdBy: item.createdBy,
  faces:
    item.target !== null
      ? [...targetFaces(item.target)]
      : // A connector's faces are its sides' (a bolt's, the holes it goes through).
        item.kind === "connector"
        ? item.targets.flatMap((t) => [...targetFaces(t)])
        : [],
  status: item.target === null ? null : item.target.status,
  review: item.target === null ? null : reviewOf(item.target),
  command: encodeCommand(item.command),
  ...directionOf(study, item),
})

/** The way a load acts now, for the app and the headless renderer to draw. */
const directionOf = (study: Study, item: Item): { direction?: Vec3 } => {
  if (item.kind !== "load") return {}
  const d = loadDirection(item, loadedGeometry(study))
  return d === null || Result.isFailure(d) ? {} : { direction: d.success.direction.vector }
}

export const selectionSnapshot = (set: NamedSet): SelectionSnapshot => ({
  name: set.name,
  createdBy: set.createdBy,
  status: set.target.status,
  review: reviewOf(set.target),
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
  /** What the next undo and redo would move (`nextUndo`, `nextRedo`); null when nothing can. */
  readonly undoNext: readonly Recorded[] | null
  readonly redoNext: readonly Recorded[] | null
  readonly run: RunSnapshot
  readonly results: ResultsSnapshot | null
  readonly lastGlobalSize: number | null
  /**
   * The mesh mesh.generate made and the study it was made for (its `meshKey`); the snapshot says
   * it is stale once the study meshes differently.
   */
  readonly generatedMesh: {
    readonly key: string
    readonly snapshot: Omit<MeshPreviewSnapshot, "stale">
  } | null
  readonly sweepLimit: number
  readonly agents: AgentsState
  /** Which folders agents may read from and write to. */
  readonly agentFolders: AgentFolders
  /** The review notes beside the study; placed on the part and results as they are now. */
  readonly markups: MarkupBook
  /** The latest proposal (session state: it is not part of the study). */
  readonly proposal: ProposalSnapshot | null
  /** The company standards in force (session state), which add their own problems. */
  readonly standards: StandardsSnapshot
}

/** The run results come from, for notes on its spots: null when there are none. */
export const runOf = (results: ResultsSnapshot | null): FollowContext["results"] =>
  results === null ? null : { run: results.finishedAt, stale: results.stale }

/** How the bodies meet, as the tree and the viewport show it. */
const connectionViews = (study: Study): ConnectionView[] => {
  const geometry = loadedGeometry(study)
  if (geometry === null) return []
  return connectionsOf(study, geometry).map((c) => ({
    interface: c.interface.id,
    between: c.between,
    handles: [handleOf(geometry, c.interface.bodies[0]), handleOf(geometry, c.interface.bodies[1])],
    fits: CONTACT_KINDS.filter(
      (k) => CONTACT_KIND[k].available && kindFits(c.interface, k) === null,
    ),
    shape: c.interface.shape,
    status: c.status,
    kind: c.kind,
    proposal: c.proposal,
    reason: c.reason,
    distance: interfaceDistance(c.interface),
    item: c.item,
    friction: c.friction,
    faces: c.interface.faces,
  }))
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
            bodies: bodyMaterials(study, g.geometry).map(({ body, material }) => ({
              id: body.id,
              handle: body.handle,
              name: body.name,
              words: bodyWords(g.geometry, body.id),
              volume: body.volume,
              bbox: body.bbox,
              centroid: body.centroid,
              faces: [...body.faces],
              material:
                material === null
                  ? null
                  : {
                      name: material.properties.name,
                      own: material !== study.materials.default,
                    },
            })),
            faces: g.geometry.index.faces,
            edges: g.geometry.index.edges,
            features: g.geometry.features,
            up: g.source.up,
            ...(g.geometry.index.report === undefined
              ? {}
              : { importReport: g.geometry.index.report }),
            ...(g.geometry.index.source.declaredUnit === undefined
              ? {}
              : { declaredUnit: g.geometry.index.source.declaredUnit }),
            ...(g.geometry.index.source.readAs === undefined
              ? {}
              : { readAs: g.geometry.index.source.readAs }),
            tessellation: parts.tessellation,
          }
  // The material every body without its own has; each body's is in `geometry.bodies`.
  const material = study.materials.default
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
    connections: connectionViews(study),
    mesh: {
      size: study.mesh.size.preset ?? study.mesh.size.size.text,
      lastGlobalSize: parts.lastGlobalSize,
      generated:
        parts.generatedMesh === null
          ? null
          : {
              ...parts.generatedMesh.snapshot,
              stale: parts.generatedMesh.key !== meshKey(study),
            },
    },
    analysis: study.analysis,
    problems: [...checkStudy(study), ...standardsProblems(study, parts.standards.inForce)],
    history: study.history.map(historySnapshot),
    // One source for both: Undo is offered exactly when it can name what it would undo.
    canUndo: parts.undoNext !== null,
    canRedo: parts.redoNext !== null,
    undoNext: parts.undoNext?.map(historySnapshot) ?? null,
    redoNext: parts.redoNext?.map(historySnapshot) ?? null,
    run: parts.run,
    results: parts.results,
    sweepLimit: parts.sweepLimit,
    markups: markupSnapshots(parts.markups, { study, results: runOf(parts.results) }),
    nextLabels: {
      support: byKind(SUPPORT_KINDS, (type) => nextItemLabel(study, { kind: "support", type })),
      load: byKind(LOAD_KINDS, (type) => nextItemLabel(study, { kind: "load", type })),
      refine: nextItemLabel(study, { kind: "refine" }),
    },
    agents: parts.agents,
    agentFolders: parts.agentFolders,
    proposal: parts.proposal,
    standards: parts.standards,
  }
}
