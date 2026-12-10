import { loadpathError } from "@loadpath/contracts"
import type { Study } from "@loadpath/study"
import { Effect, type PlatformError, Result } from "effect"
import { partPathForFile } from "./part-path.ts"
import { studyDir } from "./paths.ts"
import { type Core, type Outcome, attempt } from "./state.ts"

/*
 * Writing a file for the session: whole or not at all, its folder made, a failure in the host's
 * own words. study.save, report.export, the kept results and the review notes all write here.
 */

/** The study with its geometry path written relative to the file it is saved in (part-path.ts). */
export const forFile = (core: Core, study: Study, file: string): Study => {
  if (study.geometry.status === "none") return study
  const paths = core.platform.path
  const absolute =
    core.assets.of(study)?.stepPath ?? paths.resolve(studyDir(core), study.geometry.source.path)
  const path = partPathForFile(paths, file, absolute)
  return { ...study, geometry: { ...study.geometry, source: { ...study.geometry.source, path } } }
}

/** The host's own words for a file error (the operating system's message). */
const reasonOf = (error: PlatformError.PlatformError): string =>
  error.cause instanceof Error ? error.cause.message : error.message

/** Write `text` to `target`, creating its folder. */
export const writeText = (core: Core, target: string, text: string): Promise<Outcome<void>> =>
  writeBytes(core, target, new TextEncoder().encode(text))

/**
 * Write `text` to `target` whole or not at all: to a temporary file beside it, then renamed over
 * it, so a reader never sees half a file and a failed write leaves the old one.
 */
export const writeAtomically = (core: Core, target: string, text: string): Promise<Outcome<void>> =>
  writeBytesAtomically(core, target, new TextEncoder().encode(text))

/** Write `bytes` to `target` whole or not at all, as `writeAtomically` writes a text. */
export const writeBytesAtomically = (
  core: Core,
  target: string,
  bytes: Uint8Array,
): Promise<Outcome<void>> => {
  const { files } = core.platform
  const temporary = `${target}.${Math.random().toString(36).slice(2)}.tmp`
  return writeBytes(core, temporary, bytes, target).then((written) =>
    Result.isFailure(written)
      ? written
      : attempt(
          files.rename(temporary, target).pipe(
            // Not at all: a rename refused (a folder holds the name) takes its temporary file away.
            Effect.tapError(() => files.remove(temporary).pipe(Effect.ignore)),
            Effect.mapError((error) =>
              loadpathError(
                "WriteFailed",
                `Could not write ${target}: ${reasonOf(error)}.`,
                "Choose a folder you can write to.",
              ),
            ),
          ),
        ),
  )
}

/** Write `bytes` to `target`, creating its folder. */
export const writeBytes = (
  core: Core,
  target: string,
  bytes: Uint8Array,
  // The file the person asked for, when `target` is a temporary file beside it.
  named: string = target,
): Promise<Outcome<void>> => {
  const { files, path } = core.platform
  return attempt(
    files.makeDirectory(path.dirname(target), { recursive: true }).pipe(
      Effect.andThen(files.writeFile(target, bytes)),
      Effect.mapError((error) =>
        loadpathError(
          "WriteFailed",
          `Could not write ${named}: ${reasonOf(error)}.`,
          "Choose a folder you can write to.",
        ),
      ),
    ),
  )
}
