import { type Author, type Opened, type SessionEvent, OpenedSchema } from "@loadpath/contracts"
import { serializeStudy } from "@loadpath/study"
import { Result, Schema } from "effect"
import { installStudy, loadStudy } from "./files.ts"
import { forFile, writeText } from "./write.ts"
import { startJob } from "./jobs.ts"
import { type Core, type Outcome, fileOf, savedOf } from "./state.ts"

/*
 * Parking: a closed tab keeps its study in a copy (an ordinary study file) so reopening it brings
 * the study back as it was, its file and its unsaved changes included. Results are not kept: a
 * reopened tab runs again, as a study opened from its file does.
 */

export interface Parked {
  /** Where the copy was written. */
  readonly copy: string
  /** The study file the tab had, if any. */
  readonly file: string | null
  /** The study had changes its file did not hold. */
  readonly unsaved: boolean
}

/** Write the study as it is now to `copy`. */
export const park = async (core: Core, copy: string): Promise<Outcome<Parked>> => {
  // What is parked is the study as it is now, read before the write: a command may land meanwhile.
  const study = core.timeline.present
  const file = core.file
  const written = await writeText(core, copy, serializeStudy(forFile(core, study, copy)))
  if (Result.isFailure(written)) return Result.fail(written.failure)
  return Result.succeed({
    copy,
    file: fileOf(file)?.path ?? null,
    unsaved: study !== savedOf(file),
  })
}

/** Open a parked study in place of this session's: its file as before, unsaved changes unsaved. */
export const unpark = (
  core: Core,
  parked: Parked,
  author: Author,
  events: SessionEvent[],
): Promise<Outcome<Opened>> =>
  startJob(core, {
    kind: "open",
    answers: Schema.is(OpenedSchema),
    key: parked.copy,
    call: { author, events },
    work: async (): Promise<Outcome<Opened>> => {
      const loaded = await loadStudy(core, parked.copy, parked.file, "loadpath")
      if (Result.isFailure(loaded)) return Result.fail(loaded.failure)
      const file = parked.file === null ? null : { path: parked.file, chosenBy: author.kind }
      return Result.succeed(
        installStudy(
          core,
          loaded.success,
          file !== null && !parked.unsaved ? { type: "opened", file } : { type: "restored", file },
          events,
        ),
      )
    },
  })
