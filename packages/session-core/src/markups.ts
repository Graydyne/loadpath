import {
  type MarkupChange,
  type MarkupChanged,
  type MarkupsListed,
  type MarkupSnapshot,
  loadpathError,
} from "@loadpath/contracts"
import {
  type FollowContext,
  type MarkupBook,
  type PlaceContext,
  changeBook,
  emptyBook,
  markupSnapshots,
  markupsPathOf,
  parseBook,
  runOf,
  serializeBook,
} from "@loadpath/study"
import { Effect, Result } from "effect"
import { writeAtomically } from "./write.ts"
import { resolveWrite } from "./paths.ts"
import {
  type Call,
  type Core,
  type Outcome,
  fileOf,
  keptResults,
  resultsSnapshot,
} from "./state.ts"
import { resultSpot } from "./results-now.ts"

/*
 * The markup commands: review notes beside the study. A change goes to the notes file next to the
 * study file (written whole, atomically) before the session holds it, so the file and the session
 * never disagree; an untitled study keeps its notes in memory until it is saved. Nothing here
 * touches the study's timeline, so no note is ever in its history or undo stack.
 */

/** Where notes are placed now: the present study and the run its results come from. */
const followContext = (core: Core): FollowContext => {
  const study = core.timeline.present
  return { study, results: runOf(resultsSnapshot(core.results, study)) }
}

/** The notes as clients see them now. */
export const markupsNow = (
  core: Core,
  book: MarkupBook = core.markups,
): readonly MarkupSnapshot[] => markupSnapshots(book, followContext(core))

const placeContext = (core: Core): PlaceContext => ({
  study: core.timeline.present,
  // "max" is the same governing point as "weakest" (one material), as view.focus treats it.
  spot: () =>
    Result.flatMap(resultSpot(core), (spot) => {
      const run = keptResults(core.results)?.solved.snapshot.finishedAt
      return run === undefined
        ? Result.fail(
            loadpathError("NoResults", "The study has not been run yet.", "Run it first."),
          )
        : Result.succeed({ run, at: spot.at, place: spot.place })
    }),
})

/** The notes file of the open study, or null while it has none (untitled). */
export const markupsFile = (core: Core): string | null => {
  const file = fileOf(core.file)
  return file === null ? null : markupsPathOf(file.path)
}

/** Write the book beside the study file at `studyPath`, as `author` may. */
export const writeBook = async (
  core: Core,
  studyPath: string,
  book: MarkupBook,
  call: Pick<Call, "author">,
): Promise<Outcome<void>> => {
  const target = resolveWrite(core, markupsPathOf(studyPath), call.author)
  if (Result.isFailure(target)) return Result.fail(target.failure)
  return writeAtomically(core, target.success, serializeBook(book))
}

/** markup.add, reply, resolve, reject and reopen. */
export const changeMarkups = async (
  core: Core,
  command: MarkupChange,
  call: Call,
): Promise<Outcome<MarkupChanged>> => {
  const { author, events } = call
  const done = changeBook(
    core.markups,
    command,
    { author, at: core.platform.now() },
    placeContext(core),
  )
  if (Result.isFailure(done)) return Result.fail(done.failure)
  const { book, markup, change } = done.success
  const file = fileOf(core.file)
  if (file !== null) {
    const written = await writeBook(core, file.path, book, call)
    if (Result.isFailure(written)) return Result.fail(written.failure)
  }
  core.markups = book
  core.changed()
  core.emit({ type: "markups.changed", author, id: markup.id, change }, events)
  const shown = markupsNow(core).find((m) => m.id === markup.id)
  if (shown === undefined) throw new Error(`${markup.id} vanished from the notes`)
  return Result.succeed({
    markup: shown,
    change,
    sentence: `${author.name} (${author.kind}): ${change}`,
  })
}

export const listMarkups = (core: Core): Outcome<MarkupsListed> =>
  Result.succeed({ markups: markupsNow(core), file: markupsFile(core) })

/** The notes beside the study file at `studyPath`; none when there is no notes file. */
export const readBook = async (core: Core, studyPath: string): Promise<Outcome<MarkupBook>> => {
  const path = markupsPathOf(studyPath)
  const read = await Effect.runPromise(
    Effect.result(core.platform.files.readFileString(path, "utf8")),
  )
  if (Result.isSuccess(read)) return parseBook(read.success, path)
  if (read.failure.reason._tag === "NotFound") return Result.succeed(emptyBook)
  return Result.fail(
    loadpathError(
      "FileNotFound",
      `The review notes file ${path} could not be read: ${read.failure.message}.`,
      "Check the file's permissions; the study opens once its notes can be read.",
    ),
  )
}
