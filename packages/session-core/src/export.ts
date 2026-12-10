import {
  type LoadpathError,
  RESULT_EXPORT_FILE,
  type ResultExportFormat,
  type ResultsExport,
  type ResultsExported,
  loadpathError,
  resultExportFormatOf,
} from "@loadpath/contracts"
import { Result } from "effect"
import { writeBytes } from "./write.ts"
import { resolveWrite } from "./paths.ts"
import { currentResults } from "./results-now.ts"
import { type Call, type Core, type Outcome, attempt } from "./state.ts"

/*
 * results.export: the last run as a file for people without Loadpath (an HTML viewer, VTU for
 * ParaView, a GIF of the deformation), written where report.export writes.
 */

/** "l-bracket-results.html": the default file, in the study folder, named for the part. */
const defaultPath = (core: Core, format: ResultExportFormat): string => {
  const geometry = core.timeline.present.geometry
  const { path } = core.platform
  const part =
    geometry.status === "none"
      ? "study"
      : path.basename(geometry.source.path, path.extname(geometry.source.path))
  return `${part}-results${RESULT_EXPORT_FILE[format].ext}`
}

/** A path whose extension names another format than the one asked for is refused. */
const formatAgrees = (command: ResultsExport): Outcome<void> => {
  if (command.path === undefined) return Result.succeed(undefined)
  const named = resultExportFormatOf(command.path)
  if (named === null || named === command.format) return Result.succeed(undefined)
  const error: LoadpathError = loadpathError(
    "InvalidCommand",
    `The path ${command.path} ends in ${RESULT_EXPORT_FILE[named].ext}, but the format is "${command.format}".`,
    `Give a path ending in ${RESULT_EXPORT_FILE[command.format].ext}, or ask for format "${named}".`,
  )
  return Result.fail(error)
}

export const exportResults = async (
  core: Core,
  command: ResultsExport,
  { author }: Call,
): Promise<Outcome<ResultsExported>> => {
  const agrees = formatAgrees(command)
  if (Result.isFailure(agrees)) return Result.fail(agrees.failure)
  // The results as they are now; a path the agent may not write is refused before anything else.
  const results = currentResults(core)
  const target = await resolveWrite(core, command.path ?? defaultPath(core, command.format), author)
  if (Result.isFailure(target)) return Result.fail(target.failure)
  if (Result.isFailure(results)) return Result.fail(results.failure)
  const file = await attempt(
    results.success.solved.export({
      format: command.format,
      field: command.field ?? "vonMises",
      generatedAt: core.platform.now(),
    }),
  )
  if (Result.isFailure(file)) return Result.fail(file.failure)
  const written = await writeBytes(core, target.success, file.success.bytes)
  if (Result.isFailure(written)) return Result.fail(written.failure)
  const { frames, note } = file.success
  return Result.succeed({
    path: target.success,
    format: command.format,
    bytes: file.success.bytes.byteLength,
    ...(frames === undefined ? {} : { frames }),
    note,
  })
}
