import type {
  FaceId,
  GeometryIndex,
  HealedRepair,
  LoadpathError,
  ProbeResult,
  RenderResult,
  ReportFormat,
  ResultSummary,
  PlacedProbe,
  ResultsRender,
  ResultsSnapshot,
  RunStage,
} from "@loadpath/contracts"
import type { DrawnFaces, LoadedGeometry, Study } from "@loadpath/study"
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
  return new Map([...faces].map(([tag, f]) => [`f${tag}` as FaceId, f.corners]))
}

export interface ImportedGeometry {
  readonly index: GeometryIndex
  readonly tessellation: PackedTessellation
}

/** Reads a part: its face index and the triangles the app draws. */
export class Mesher extends Context.Service<
  Mesher,
  {
    /** Import the part at `path` (absolute), using `scratchDir` for any files it writes. */
    readonly importPart: (
      path: string,
      scratchDir: string,
    ) => Effect.Effect<ImportedGeometry, LoadpathError>
    /**
     * geometry.heal: write a healed copy of the part at `path` to `outPath` (both absolute),
     * closing gaps and removing slivers narrower than `tolerance` mm.
     */
    readonly healPart: (
      path: string,
      outPath: string,
      tolerance: number,
    ) => Effect.Effect<HealedRepair, LoadpathError>
  }
>()("@loadpath/session-core/Mesher") {}

/** A study that passed `checkStudy`: geometry loaded and a material assigned. */
export interface ReadyStudy {
  readonly study: Study
  readonly geometry: LoadedGeometry
  readonly material: NonNullable<Study["material"]>
}

export const readyStudy = (study: Study): ReadyStudy | null =>
  study.geometry.status === "loaded" && study.material !== null
    ? { study, geometry: study.geometry.geometry, material: study.material }
    : null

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
  readonly onProgress: (stage: RunStage, withinStage: number) => void
}

/** The results snapshot without its staleness, which the session decides. */
export type PublishedResults = Omit<ResultsSnapshot, "stale" | "staleReason">

/** A published run: its snapshot and the reads only its fields can answer. */
export interface Solved {
  readonly summary: ResultSummary
  readonly snapshot: PublishedResults
  readonly probe: (command: PlacedProbe) => Result.Result<ProbeResult, LoadpathError>
  /** A result field drawn from this run's fields (the session draws "setup" itself). */
  readonly render: (command: ResultsRender) => Result.Result<RenderResult, LoadpathError>
  /** The report of this run in one format, as its file's bytes, and the pictures in it. */
  readonly report: (input: {
    /** The study file text as it would be saved, for the report's fingerprint. */
    readonly studyFile: string
    readonly generatedAt: string
    readonly format: ReportFormat
  }) => Effect.Effect<
    { readonly bytes: Uint8Array; readonly images: readonly string[] },
    LoadpathError
  >
}

/** A solved study before its fields are published (a sweep publishes none). */
export interface Solution {
  readonly summary: ResultSummary
  /** Publish the fields as blobs; the run's results from then on. */
  readonly publish: (finishedAt: string) => Solved
}

/** Meshes and solves a ready study. Interrupting the effect stops the solve. */
export class Solver extends Context.Service<
  Solver,
  { readonly solve: (input: SolveInput) => Effect.Effect<Solution, LoadpathError> }
>()("@loadpath/session-core/Solver") {}

/** Draws the setup (the part with its supports and loads) for results.render "setup". */
export class Renderer extends Context.Service<
  Renderer,
  {
    readonly setup: (
      command: ResultsRender,
      study: Study,
      tessellation: PackedTessellation | null,
    ) => Result.Result<RenderResult, LoadpathError>
  }
>()("@loadpath/session-core/Renderer") {}

/** Every service a session runs with. */
export type SessionServices = FileSystem.FileSystem | Path.Path | Mesher | Solver | Renderer | Blobs
