import {
  type RenderResult,
  REPORT_FILE,
  type ReportExport,
  type ReportFormat,
  type ReportResult,
  type ResultSummary,
  type PlacedList,
  type PlacedRender,
  type ResultsListed,
  loadpathError,
  reportCompany,
  reportFormatOf,
} from "@loadpath/contracts"
import { serializeStudy } from "@loadpath/study"
import { Result } from "effect"
import { forFile, writeBytes } from "./write.ts"
import { comparedFor, previousRun } from "./compare.ts"
import { awaitJob } from "./jobs.ts"
import { renderMesh } from "./mesh.ts"
import { markupsNow } from "./markups.ts"
import { resolveWrite } from "./paths.ts"
import { currentResults } from "./results-now.ts"
import { stampInForce } from "./standards.ts"

import { withStanding } from "./candidates.ts"
import { diffFor, withDiff } from "./run-log.ts"
import { type Call, type Core, type Outcome, attempt } from "./state.ts"
import type { Viewers } from "./view.ts"

/*
 * The result reads (summary, list, render) and report.export.
 */

/**
 * The last run's summary. A run in progress is about to replace it, so this waits for that run;
 * a last run that failed or was cancelled answers with its error, so whoever waits for a run (a
 * client that attached after its own call timed out) learns how it ended.
 */
export const summary = async (core: Core): Promise<Outcome<ResultSummary>> => {
  const job = core.job
  if (job.state === "busy" && job.kind === "run") await awaitJob(job)
  if (core.results.state === "failed") return Result.fail(core.results.error)
  // With an earlier run kept, the summary says how this one compares with it.
  // With an earlier run logged, it says how this run's verdict differs (run-log.ts).
  return Result.map(currentResults(core), (r) => {
    const compared = comparedFor(core, r)
    const diffed = withStanding(core, r, withDiff(core, r, r.solved.summary))
    return compared === undefined ? diffed : { ...diffed, compared }
  })
}

/** results.list: a table of the last run's values, if they still describe the study. */
export const listResults = (core: Core, command: PlacedList): Outcome<ResultsListed> =>
  Result.flatMap(currentResults(core), (r) => r.solved.list(command))

/**
 * The setup drawn from the present study; a result field from the last run, if it still fits;
 * with `compare`, beside (or minus) the run before it.
 */
export const renderResults = (core: Core, command: PlacedRender): Outcome<RenderResult> => {
  const study = core.timeline.present
  // The mesh before any run is the one mesh.generate made.
  if (
    command.field === "meshQuality" ||
    (command.field === "mesh" && core.mesh !== null && Result.isFailure(currentResults(core)))
  )
    return renderMesh(core, command)
  if (command.field === "setup")
    return core.platform.renderer.setup(command, study, core.assets.of(study)?.tessellation ?? null)
  return Result.flatMap(currentResults(core), (r) => {
    if (command.compare === undefined) return r.solved.render(command)
    return Result.flatMap(previousRun(core), (p) => r.solved.render(command, p.solved))
  })
}

/** "l-bracket-report.pdf": the default report file, in the study folder, named for the part. */
const defaultReportPath = (core: Core, format: ReportFormat): string => {
  const geometry = core.timeline.present.geometry
  const { path } = core.platform
  const part =
    geometry.status === "none"
      ? "study"
      : path.basename(geometry.source.path, path.extname(geometry.source.path))
  return `${part}-report${REPORT_FILE[format].ext}`
}

/** The format asked for, else the one the path's extension names, else HTML; never both differing. */
const formatOf = (command: ReportExport): Outcome<ReportFormat> => {
  const named = command.path === undefined ? null : reportFormatOf(command.path)
  if (command.format !== undefined && named !== null && named !== command.format)
    return Result.fail(
      loadpathError(
        "InvalidCommand",
        `The path ${command.path ?? ""} ends in ${REPORT_FILE[named].ext}, but the format is "${command.format}".`,
        `Give a path ending in ${REPORT_FILE[command.format].ext}, or leave out "format" to write ${named}.`,
      ),
    )
  return Result.succeed(command.format ?? named ?? "html")
}

export const exportReport = async (
  core: Core,
  viewers: Viewers,
  command: ReportExport,
  { author, events }: Call,
): Promise<Outcome<ReportResult>> => {
  const format = formatOf(command)
  if (Result.isFailure(format)) return Result.fail(format.failure)
  // The results as they are now; a path the agent may not write is refused before anything else.
  const results = currentResults(core)
  const path = command.path ?? defaultReportPath(core, format.success)
  const target = await resolveWrite(core, path, author)
  if (Result.isFailure(target)) return Result.fail(target.failure)
  if (Result.isFailure(results)) return Result.fail(results.failure)
  const { study, solved } = results.success
  const diff = diffFor(core, results.success)
  const report = await attempt(
    solved.report({
      ...(diff === undefined ? {} : { diff }),
      studyFile: serializeStudy(forFile(core, study, target.success), stampInForce(core)),
      generatedAt: core.platform.now(),
      format: format.success,
      notes: markupsNow(core),
      summary: solved.summary,
      company: reportCompany(core.standards),
    }),
  )
  if (Result.isFailure(report)) return Result.fail(report.failure)
  const { bytes, images } = report.success
  const written = await writeBytes(core, target.success, bytes)
  if (Result.isFailure(written)) return Result.fail(written.failure)
  const value: ReportResult = {
    path: target.success,
    format: format.success,
    bytes: bytes.byteLength,
    images: [...images],
  }
  if (command.show !== true) return Result.succeed(value)
  // Only an app that shows the study can open its report view; headless, nothing changes.
  if (viewers.camera(Date.parse(core.platform.now())).kind === "no-app")
    return Result.succeed({ ...value, app: "no-app" })
  core.emit({ type: "report.show", author, path: target.success, format: format.success }, events)
  return Result.succeed({ ...value, app: "shown" })
}
