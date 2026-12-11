import { NodeFileSystem, NodePath } from "@effect/platform-node"
import { type Paper, PRINT_IMAGE_PX, type PrintPdf, exportReport } from "@loadpath/report"
import {
  type BlobStore,
  Blobs,
  Mesher,
  type PackedTessellation,
  Renderer,
  type SessionServices,
  type Solved,
  Solver,
  readyMaterials,
} from "@loadpath/session-core"
import type {
  LoadpathError,
  MeshStudy,
  PlacedRender,
  ReportFormat,
  ToolVersions,
} from "@loadpath/contracts"
import { LINEAR_SOLVERS, loadpathError } from "@loadpath/contracts"
import { withMeshStudy } from "@loadpath/study"
import { staticSummaryOf } from "@loadpath/contracts"
import { mesherVersions } from "@loadpath/mesher-gmsh"
import { ccxSolvers, ccxVersion } from "@loadpath/solver-calculix"
import {
  type ToolServices,
  Tools,
  currentOs,
  machineToolMemoryLimit,
  untilSettled,
} from "@loadpath/tools"
import { Effect, Layer, Result } from "effect"
import { healStep, importStep } from "./geometry.ts"
import { MissingModule } from "./optional-module.ts"
import { NoChromium } from "./pdf.ts"
import { runAnalysis } from "./pipeline/kinds.ts"
import { meshFitProblems } from "./pipeline/mesh-fit.ts"
import { runMeshStudy } from "./pipeline/mesh-study.ts"
import { meshCache, meshOnly } from "./pipeline/mesh-preview.ts"
import { meshPreviewOf } from "./mesh-view.ts"
import { comparePicture } from "./compare.ts"
import { exportFile } from "./export/index.ts"
import { analysisFrom, keptFieldsOf } from "./kept-run.ts"
import { listResults } from "./list.ts"
import { type ReportSources, reportInput } from "./report.ts"
import { LOADPATH_VERSION } from "./version.ts"
import { type RunResults, publishResults } from "./results.ts"
import { probe } from "./results/probe.ts"
import { render, renderAnswer, renderInput } from "./results/render.ts"

/*
 * The session's services on this machine: gmsh imports parts, gmsh and CalculiX solve them, the
 * headless renderer draws pictures, and files are on disk.
 */

const REPORT_FIELDS = ["setup", "vonMises", "displacement", "safetyFactor"] as const

/** A picture of the study (setup) or of a run's field, as results.render answers it. */
const picture = (
  command: PlacedRender,
  study: RunResults["study"],
  tessellation: PackedTessellation | null,
  results: RunResults | null,
) =>
  Result.map(
    Result.flatMap(renderInput(command, study, tessellation, results), (options) =>
      render(options, command.field),
    ),
    renderAnswer,
  )

/** How reports are written on this host: the paper, and the Chromium that prints PDFs. */
export interface ReportHost {
  readonly paper: Paper
  readonly printPdf: PrintPdf
}

/** The on-screen size of a report picture; printed formats draw theirs at print resolution. */
const SCREEN_IMAGE_PX = { width: 800, height: 600 } as const

/**
 * The report's pictures; a field that does not apply (no yield strength, refused run) has none.
 * Every format puts them on a white page, so they are drawn on the light background: the dark
 * viewport slate would print as a block of ink.
 */
const reportImages = (
  results: RunResults,
  tessellation: PackedTessellation,
  format: ReportFormat,
) => {
  const { width, height } = format === "html" ? SCREEN_IMAGE_PX : PRINT_IMAGE_PX
  const images: Record<string, Uint8Array> = {}
  for (const field of REPORT_FIELDS) {
    const view: PlacedRender = {
      cmd: "results.render",
      field,
      view: "iso",
      width,
      height,
      theme: "light",
    }
    const input = renderInput(view, results.study, tessellation, results)
    if (Result.isFailure(input)) continue
    const image = render(input.success, field)
    if (Result.isFailure(image)) return Result.fail(image.failure)
    images[field] = image.success.png
  }
  return Result.succeed(images)
}

const reportError = (error: unknown): LoadpathError =>
  error instanceof MissingModule
    ? loadpathError(
        "ToolMissing",
        "PDF reports are printed by Chromium, and this copy of the loadpath command ships without the module that drives it.",
        'Export the PDF from the Loadpath app, or through `loadpath mcp` while the app is open (it prints with the app). Or export "html" or "docx", which need no browser.',
      )
    : error instanceof NoChromium
      ? loadpathError(
          "ToolMissing",
          `PDF reports are printed by Chromium, and none could be started (tried ${error.tried.join(", ")}).`,
          'Install Google Chrome or Microsoft Edge, or set LOADPATH_CHROMIUM to a Chromium executable. Or export "html" or "docx", which need no browser.',
        )
      : loadpathError(
          "ReportFailed",
          `The report could not be built: ${error instanceof Error ? error.message : String(error)}.`,
          "This is a bug in Loadpath; results.summary still has the verdict and numbers.",
        )

/** The report file's bytes in one format. */
const reportBytes = (
  host: ReportHost,
  results: RunResults,
  images: Readonly<Record<string, Uint8Array>>,
  about: Pick<
    ReportSources,
    "studyFile" | "generatedAt" | "notes" | "diff" | "summary" | "company"
  >,
  format: ReportFormat,
) =>
  Effect.tryPromise({
    try: () =>
      exportReport(reportInput({ analysis: results.analysis, images, ...about }), format, host),
    catch: reportError,
  })

/** A published run, with the reads its fields answer. */
/** Each published run's own results, so a compare can draw the run before it. */
const published = new WeakMap<Solved, RunResults>()

const solvedOf = (
  host: ReportHost,
  blobs: BlobStore,
  results: RunResults,
  tessellation: PackedTessellation,
  tools: Layer.Layer<ToolServices>,
): Solved => {
  const solved = solvedFields(host, blobs, results, tessellation, tools)
  published.set(solved, results)
  return solved
}

const solvedFields = (
  host: ReportHost,
  blobs: BlobStore,
  results: RunResults,
  tessellation: PackedTessellation,
  tools: Layer.Layer<ToolServices>,
): Solved => ({
  summary: results.analysis.summary,
  snapshot: results.snapshot,
  probe: (command) => probe(results, command),
  render: (command, previous) => {
    if (command.compare === undefined) return picture(command, results.study, tessellation, results)
    const before = previous === undefined ? undefined : published.get(previous)
    return before === undefined
      ? Result.fail(
          loadpathError(
            "NoResults",
            "There is no earlier run's fields to compare with.",
            "Run the study twice, then compare.",
          ),
        )
      : comparePicture({ ...command, compare: command.compare }, results, before, tessellation)
  },
  list: (command) => listResults(results, command),
  meshKey: results.meshKey,
  bytes: results.bytes,
  release: () => blobs.clear(results.group),
  keep: () => keptFieldsOf(results.analysis),
  // Drawing a GIF takes a few seconds: it runs when the effect does, not when it is built.
  export: (input) =>
    Effect.suspend(() => Effect.fromResult(exportFile(results, tessellation, input))),
  report: ({ studyFile, generatedAt, format, notes, diff, summary, company }) =>
    Effect.fromResult(reportImages(results, tessellation, format)).pipe(
      Effect.flatMap((images) =>
        reportBytes(
          host,
          results,
          images,
          {
            studyFile,
            generatedAt,
            notes,
            summary,
            company,
            ...(diff === undefined ? {} : { diff }),
          },
          format,
        ).pipe(Effect.map((bytes) => ({ bytes, images: Object.keys(images) }))),
      ),
    ),
  // The same run with its mesh study: its fields (and their blob group) are shared, not copied.
  converge: ({ part, region, finer, workDir, onProgress }) =>
    untilSettled((signal) =>
      runMeshStudy({
        analysis: results.analysis,
        region,
        finer,
        stepPath: part.stepPath,
        workDir,
        onProgress,
        signal,
        tools,
      }),
    ).pipe(
      Effect.flatMap(Effect.fromResult),
      Effect.map((study) => solvedOf(host, blobs, withStudy(results, study), tessellation, tools)),
    ),
})

/** `results` with `study` in its summary (and the check and band that come with it). */
const withStudy = (results: RunResults, study: MeshStudy): RunResults => {
  const analysis = results.analysis
  // Only a static run with numbers is studied.
  const own = staticSummaryOf(analysis.summary)
  if (analysis.solution === null || own === null) return results
  const summary = withMeshStudy(
    own,
    study,
    readyMaterials(analysis.ready).some((m) => m.properties.printed),
  )
  return {
    ...results,
    analysis: { ready: analysis.ready, summary, solution: analysis.solution },
    snapshot: { ...results.snapshot, summary },
  }
}

const mesher = (tools: Layer.Layer<ToolServices>) =>
  Layer.succeed(Mesher, {
    importPart: (path, scratchDir, units) =>
      Effect.promise(() => importStep(path, scratchDir, tools, units)).pipe(
        Effect.flatMap(Effect.fromResult),
      ),
    healPart: (path, outPath, tolerance, units) =>
      Effect.promise(() => healStep(path, outPath, tolerance, tools, units)).pipe(
        Effect.flatMap(Effect.fromResult),
      ),
  })

/** The tools this session runs, each asked its version; null for one missing or silent. */
const toolVersions = (tools: Layer.Layer<ToolServices>): Effect.Effect<ToolVersions> =>
  Effect.gen(function* () {
    const [ccx, meshing] = yield* Effect.all(
      [ccxVersion, mesherVersions.pipe(Effect.orElseSucceed(() => null))],
      { concurrency: 2 },
    )
    const path = (yield* Tools).ccx
    const linked = path === null ? new Set() : yield* ccxSolvers(path)
    return {
      loadpath: LOADPATH_VERSION,
      ccx,
      linearSolvers: LINEAR_SOLVERS.filter((s) => linked.has(s)),
      gmsh: meshing?.gmsh ?? null,
      occ: meshing?.occ ?? null,
    }
  }).pipe(Effect.provide(tools))

const solver = (tools: Layer.Layer<ToolServices>, host: ReportHost) =>
  Layer.effect(
    Solver,
    Effect.gen(function* () {
      const blobs = yield* Blobs
      const meshes = meshCache()
      return {
        // Asked when a study with kept results opens, so an update between opens is seen; each
        // ccx probe is cached by its binary's path, size and modification time.
        toolVersions: toolVersions(tools),
        meshProblems: (study, geometry) =>
          meshFitProblems(study, geometry, machineToolMemoryLimit(currentOs())),
        mesh: ({ study, geometry, part, workDir, onProgress }) =>
          untilSettled((signal) =>
            meshOnly({
              study,
              geometry,
              stepPath: part.stepPath,
              workDir,
              onProgress: (within) => onProgress("meshing", within),
              signal,
              tools,
              cache: meshes,
            }),
          ).pipe(
            Effect.flatMap(Effect.fromResult),
            Effect.map(({ meshed, plan }) => meshPreviewOf(blobs, study, meshed, plan)),
          ),
        // A run kept beside its study, published again just as its solve published it.
        restore: ({ ready, part, summary, finishedAt, fields }) =>
          Result.map(analysisFrom(ready, summary, fields), (analysis) =>
            solvedOf(
              host,
              blobs,
              publishResults(blobs, analysis, finishedAt),
              part.tessellation,
              tools,
            ),
          ),
        // Interrupting the effect aborts the signal and waits: the mesher and solver kill their
        // processes, and study.cancel answers only once they have exited.
        solve: ({ ready, part, workDir, onProgress, previous }) =>
          untilSettled((signal) =>
            runAnalysis({
              ready,
              stepPath: part.stepPath,
              workDir,
              onProgress,
              signal,
              tools,
              previous,
              meshes,
            }),
          ).pipe(
            Effect.flatMap(Effect.fromResult),
            Effect.map((analysis) => ({
              summary: analysis.summary,
              publish: (finishedAt: string) =>
                solvedOf(
                  host,
                  blobs,
                  publishResults(blobs, analysis, finishedAt),
                  part.tessellation,
                  tools,
                ),
            })),
          ),
      }
    }),
  )

const renderer = Layer.succeed(Renderer, {
  setup: (command, study, tessellation) => picture(command, study, tessellation, null),
})

/** Every session service on this machine, with these native tools and this report host. */
export const nodeLayer = (
  tools: Layer.Layer<ToolServices>,
  report: ReportHost,
): Layer.Layer<SessionServices> =>
  Layer.mergeAll(mesher(tools), solver(tools, report), renderer).pipe(
    Layer.provideMerge(Blobs.layer),
    Layer.provideMerge(Layer.mergeAll(NodeFileSystem.layer, NodePath.layer)),
  )
