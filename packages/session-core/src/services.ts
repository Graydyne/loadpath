import {
  type Body,
  type GeometryIndex,
  type HealedRepair,
  type LengthUnit,
  type LoadpathError,
  type MeshPreviewSnapshot,
  type MeshStudyRegion,
  type MeshSummary,
  type ProbeResult,
  type RenderResult,
  type MarkupSnapshot,
  type ReportFormat,
  type ResultSummary,
  type ReportCompany,
  type PlacedProbe,
  type PreviousRun,
  type Problem,
  type ToolVersions,
  type EXPORT_PLOTS,
  type PlacedList,
  type PlacedRender,
  type ResultExportFormat,
  type ResultsListed,
  type ResultsSnapshot,
  type RunStage,
  type SolveIncrement,
  type VerdictDiff,
  FaceIdSchema,
} from "@loadpath/contracts"
import {
  type DrawnFaces,
  type LoadedGeometry,
  type Material,
  type Study,
  bodyMaterials,
} from "@loadpath/study"
import { Context, type Effect, type FileSystem, type Path, type Result } from "effect"
import type { Blobs } from "./blobs.ts"

/*
 * What the session needs from its host, as services. The server provides Node layers (gmsh,
 * CalculiX, the disk); the web demo provides in-memory layers with a canned mesher and solver.
 * The file system and paths are Effect's own `FileSystem` and `Path`; the clock is Effect's
 * `Clock`, which every runtime has.
 */

/** A part's display triangles in one set of arrays, as served to the UI. */
export interface PackedTessellation {
  /** xyz per vertex, mm. */
  readonly positions: Float32Array
  /** Outward unit normal per vertex. */
  readonly normals: Float32Array
  /** Triangles, counter-clockwise from outside. */
  readonly indices: Uint32Array
  /** Gmsh face tag per triangle (face "f12" → 12). */
  readonly faceIds: Uint32Array
}

/** Each face's drawn triangles (study's DrawnFaces), from the packed tessellation. */
export const drawnOf = (t: PackedTessellation): DrawnFaces => {
  const counts = new Map<number, number>()
  for (const tag of t.faceIds) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  const faces = new Map(
    [...counts].map(([tag, n]) => [tag, { at: 0, corners: new Float32Array(n * 9) }]),
  )
  for (let tri = 0; tri < t.faceIds.length; tri++) {
    const face = faces.get(t.faceIds[tri] ?? 0)
    if (face === undefined) continue
    for (let c = 0; c < 3; c++) {
      const v = t.indices[tri * 3 + c] ?? 0
      for (let k = 0; k < 3; k++) face.corners[face.at++] = t.positions[v * 3 + k] ?? 0
    }
  }
  return new Map([...faces].map(([tag, f]) => [FaceIdSchema.make(`f${tag}`), f.corners]))
}

export interface ImportedGeometry {
  readonly index: GeometryIndex
  readonly tessellation: PackedTessellation
}

/** Reads a part: its face index and the triangles the app draws. */
export class Mesher extends Context.Service<
  Mesher,
  {
    /**
     * Import the part at `path` (absolute), using `scratchDir` for any files it writes; `units`
     * reads its lengths in that unit instead of the one the file declares.
     */
    readonly importPart: (
      path: string,
      scratchDir: string,
      units?: LengthUnit,
    ) => Effect.Effect<ImportedGeometry, LoadpathError>
    /**
     * geometry.heal: write a healed copy of the part at `path` to `outPath` (both absolute),
     * closing gaps and removing slivers narrower than `tolerance` mm.
     */
    readonly healPart: (
      path: string,
      outPath: string,
      tolerance: number,
      units?: LengthUnit,
    ) => Effect.Effect<HealedRepair, LoadpathError>
  }
>()("@loadpath/session-core/Mesher") {}

/** A body of a ready study and the material it is solved with. */
export interface ReadyBody {
  readonly body: Body
  readonly material: Material
}

/** A study that passed `checkStudy`: geometry loaded and a material for every body. */
export interface ReadyStudy {
  readonly study: Study
  readonly geometry: LoadedGeometry
  /** Every body with its material, in the geometry's body order. */
  readonly bodies: readonly [ReadyBody, ...ReadyBody[]]
}

export const readyStudy = (study: Study): ReadyStudy | null => {
  if (study.geometry.status !== "loaded") return null
  const { geometry } = study.geometry
  const bodies = bodyMaterials(study, geometry).flatMap(({ body, material }) =>
    material === null ? [] : [{ body, material }],
  )
  const [first, ...rest] = bodies
  if (first === undefined || bodies.length !== geometry.index.bodies.length) return null
  return { study, geometry, bodies: [first, ...rest] }
}

/** The ready study's materials, each once, in body order. */
export const readyMaterials = (ready: ReadyStudy): readonly [Material, ...Material[]] => {
  const [first, ...rest] = ready.bodies
  const others = rest
    .map((b) => b.material)
    .filter((m, i, all) => m !== first.material && all.indexOf(m) === i)
  return [first.material, ...others]
}

/** The one material every body has, or null when bodies differ. */
export const sharedMaterial = (ready: ReadyStudy): Material | null => {
  const [only, ...others] = readyMaterials(ready)
  return others.length === 0 ? only : null
}

/** An imported part: where its file is and the triangles the mesher made of it. */
export interface Part {
  /** Absolute path of the part's file, as the mesher imported it. */
  readonly stepPath: string
  readonly tessellation: PackedTessellation
}

export interface SolveInput {
  readonly ready: ReadyStudy
  readonly part: Part
  /** Scratch folder for this solve. */
  readonly workDir: string
  /** The stage the solve is in and how far into it, 0 to 1 (contracts `progressOf` places it). */
  readonly onProgress: (stage: RunStage, withinStage: number, increment?: SolveIncrement) => void
  /** The last run kept with the study, which the summary's `run.change` compares with. */
  readonly previous: PreviousRun | null
}

/** An array of a kept run's fields, as raw bytes on disk (kept-results.ts). */
export type KeptArray = Float64Array | Float32Array | Uint32Array | Uint16Array | Uint8Array

/**
 * A run as data, to keep beside the study and publish again after a relaunch: a JSON-safe
 * document and its arrays by name. Only the solver that made it reads it back (`Solver.restore`).
 */
export interface KeptFields {
  readonly document: unknown
  readonly arrays: Readonly<Record<string, KeptArray>>
}

/** What `Solver.restore` publishes again: a kept run of `ready`'s study on its part. */
export interface RestoreInput {
  readonly ready: ReadyStudy
  readonly part: Part
  readonly summary: ResultSummary
  readonly finishedAt: string
  readonly fields: KeptFields
}

/** The results snapshot without its staleness, which the session decides. */
export type PublishedResults = Omit<ResultsSnapshot, "stale" | "staleReason">

/** A published run: its snapshot and the reads only its fields can answer. */
export interface Solved {
  readonly summary: ResultSummary
  readonly snapshot: PublishedResults
  readonly probe: (command: PlacedProbe) => Result.Result<ProbeResult, LoadpathError>
  /**
   * A result field drawn from this run's fields (the session draws "setup" itself). With
   * `compare`, `previous` is the run before it (the session refuses compare without one).
   */
  readonly render: (
    command: PlacedRender,
    previous?: Solved,
  ) => Result.Result<RenderResult, LoadpathError>
  /** A table of this run's values along a path, over faces or on a section (results.list). */
  readonly list: (command: PlacedList) => Result.Result<ResultsListed, LoadpathError>
  /** Equal for two runs exactly when their meshes are the same, node for node. */
  readonly meshKey: string
  /** The bytes of this run's published blobs: what keeping it costs. */
  readonly bytes: number
  /** Drop this run's published blobs (the session no longer keeps it). */
  readonly release: () => void
  /** This run's fields as data to write beside the study; null once they were let go. */
  readonly keep: () => KeptFields | null
  /**
   * study.converge: a mesh-independence study of this run on its part. Answers the same run, its
   * fields shared, with the study in its summary (`meshStudy`, the check, the verdict's band).
   * Interrupting the effect stops the mesher and solver.
   */
  readonly converge: (input: ConvergeInput) => Effect.Effect<Solved, LoadpathError>
  /** This run's results as a file for people without Loadpath (results.export). */
  readonly export: (input: {
    readonly format: ResultExportFormat
    readonly field: (typeof EXPORT_PLOTS)[number]
    readonly generatedAt: string
  }) => Effect.Effect<ExportedFile, LoadpathError>
  /** The report of this run in one format, as its file's bytes, and the pictures in it. */
  readonly report: (input: {
    /** The study file text as it would be saved, for the report's fingerprint. */
    readonly studyFile: string
    readonly generatedAt: string
    readonly format: ReportFormat
    /** The review notes beside the study, placed as they are now; the open ones are reported. */
    readonly notes: readonly MarkupSnapshot[]
    /** How this run's verdict differs from the run before it, when one is logged. */
    readonly diff?: VerdictDiff
    /** The summary as the session shows it: judged against the company standards in force. */
    readonly summary: ResultSummary
    /** What the standards in force print in the report; null when none apply. */
    readonly company: ReportCompany | null
  }) => Effect.Effect<
    { readonly bytes: Uint8Array; readonly images: readonly string[] },
    LoadpathError
  >
}

/** What a mesh study (study.converge) of a published run needs from the session. */
interface ConvergeInput {
  readonly part: Part
  readonly region: MeshStudyRegion
  readonly finer: boolean
  /** Scratch folder for the study's meshes and solves. */
  readonly workDir: string
  /** Which extra mesh (0 or 1), its stage and how far into it. */
  readonly onProgress: (mesh: 0 | 1, stage: RunStage, withinStage: number) => void
}

/** A results.export file: its bytes, the frames of an animation, and what it holds in words. */
export interface ExportedFile {
  readonly bytes: Uint8Array
  readonly frames?: number
  readonly note: string
}

/** A solved study before its fields are published (a sweep publishes none). */
export interface Solution {
  readonly summary: ResultSummary
  /** Publish the fields as blobs; the run's results from then on. */
  readonly publish: (finishedAt: string) => Solved
}

/** What mesh.generate meshes: the study as set up on its part (no material needed). */
export interface MeshInput {
  readonly study: Study
  readonly geometry: LoadedGeometry
  readonly part: Part
  /** Scratch folder for this mesh. */
  readonly workDir: string
  readonly onProgress: (stage: RunStage, withinStage: number) => void
}

/** A mesh made on its own: what it is, its picture for the app, and its quality plot. */
export interface MeshPreview {
  readonly summary: MeshSummary
  /** Publish its skin and quality as blobs: the snapshot's `mesh.generated`, without staleness. */
  readonly publish: () => Omit<MeshPreviewSnapshot, "stale">
  /** results.render of the mesh on its own ("meshQuality", "mesh"). */
  readonly render: (command: PlacedRender) => Result.Result<RenderResult, LoadpathError>
}

/**
 * Meshes and solves a ready study. Interrupting the effect stops the solve. A mesh made by `mesh`
 * is kept, and a solve of a study that meshes the same reuses it.
 */
export class Solver extends Context.Service<
  Solver,
  {
    readonly solve: (input: SolveInput) => Effect.Effect<Solution, LoadpathError>
    readonly mesh: (input: MeshInput) => Effect.Effect<MeshPreview, LoadpathError>
    /**
     * Publish a run kept beside the study again, exactly as it was published after its solve. Fails
     * with a plain reason when the kept data does not describe a run this solver can read.
     */
    readonly restore: (input: RestoreInput) => Result.Result<Solved, string>
    /**
     * What stops the study's mesh on this machine before it is made (MeshTooLarge: it would not fit
     * in memory), for study.check; study.run and mesh.generate refuse with the same problems.
     */
    readonly meshProblems: (study: Study, geometry: LoadedGeometry) => readonly Problem[]
    /** The tools on this machine and their versions, for a draft issue; null for one not found. */
    readonly toolVersions: Effect.Effect<ToolVersions>
  }
>()("@loadpath/session-core/Solver") {}

/** Draws the setup (the part with its supports and loads) for results.render "setup". */
export class Renderer extends Context.Service<
  Renderer,
  {
    readonly setup: (
      command: PlacedRender,
      study: Study,
      tessellation: PackedTessellation | null,
    ) => Result.Result<RenderResult, LoadpathError>
  }
>()("@loadpath/session-core/Renderer") {}

/** Every service a session runs with. */
export type SessionServices = FileSystem.FileSystem | Path.Path | Mesher | Solver | Renderer | Blobs
