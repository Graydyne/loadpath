import {
  type Author,
  type ResultSummary,
  ResultSummarySchema,
  decodeOrError,
  toolsMatch,
} from "@loadpath/contracts"
import { type Study, parseStudy, serializeStudy, judgedAgain } from "@loadpath/study"
import { Effect, Result, Schema } from "effect"
import { forFile, writeAtomically, writeBytesAtomically } from "./write.ts"
import { setupKey } from "./last-run.ts"
import { resolveWrite } from "./paths.ts"
import { type KeptArray, type KeptFields, readyStudy } from "./services.ts"
import {
  type Core,
  NO_RESULTS,
  type Outcome,
  type ResultsState,
  type RunResults,
  fileOf,
  keptResults,
} from "./state.ts"

/*
 * The last good run kept beside its study (issue #4), so a quit, a relaunch or a restart to update
 * opens it again with no new solve. `bracket.loadpath.json` keeps it in `bracket.loadpath.results/`:
 *
 * - `fields.bin`: the solver's arrays, raw and little-endian, one after another (8-byte aligned).
 * - `results.json`: the summary (encoded with the contract's schema), the study exactly as it was
 *   solved, the solver's own document, where each array lies, and a checksum over all of it.
 *
 * The study file stays small and diffable. The fields are written first and the document last,
 * each through a temporary file, so a reader sees a whole run or a checksum that does not match.
 * A run comes back current only when the study it solved has the setup of the study opened now;
 * otherwise it comes back out of date, as after an edit. A file that cannot be read is ignored
 * with a plain note, and the study opens without results.
 */

const FORMAT = "loadpath.results"
const DOCUMENT = "results.json"
const FIELDS = "fields.bin"

const DTYPES = ["float64", "float32", "uint32", "uint16", "uint8"] as const
type DType = (typeof DTYPES)[number]

const ArrayEntrySchema = Schema.Struct({
  name: Schema.String,
  dtype: Schema.Literals(DTYPES),
  length: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  offset: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
})

const ResultsFileSchema = Schema.Struct({
  format: Schema.Literal(FORMAT),
  version: Schema.Literal(1),
  /** The study as it was solved, as its file would hold it. */
  study: Schema.String,
  finishedAt: Schema.String,
  summary: Schema.Unknown,
  /** The solver's own document (KeptFields.document). */
  run: Schema.Unknown,
  arrays: Schema.Array(ArrayEntrySchema),
  bytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  checksum: Schema.String,
})

/** `bracket.loadpath.json` → `bracket.loadpath.results`. */
export const resultsDirOf = (studyPath: string): string =>
  `${studyPath.replace(/\.loadpath\.json$/i, "").replace(/\.json$/i, "")}.loadpath.results`

/** Each kept array type by its dtype: one table, so a new type cannot be stored as another. */
const ARRAYS = {
  float64: Float64Array,
  float32: Float32Array,
  uint32: Uint32Array,
  uint16: Uint16Array,
  uint8: Uint8Array,
} as const satisfies Readonly<Record<DType, new (buffer: ArrayBuffer) => KeptArray>>

const dtypeOf = (array: KeptArray): DType =>
  DTYPES.find((d) => array instanceof ARRAYS[d]) ?? "uint8"

const BYTES: Readonly<Record<DType, number>> = {
  float64: 8,
  float32: 4,
  uint32: 4,
  uint16: 2,
  uint8: 1,
}

const align8 = (n: number): number => Math.ceil(n / 8) * 8

/** cyrb53 over 32-bit words then a text: a key that changes when any byte does. */
const checksumOf = (bytes: Uint8Array, text: string): string => {
  let h1 = 0xdeadbeef ^ bytes.byteLength
  let h2 = 0x41c6ce57 ^ text.length
  const mix = (c: number) => {
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  // The fields are 8-byte aligned and padded, so they are whole words. A file read from disk may
  // start anywhere in a shared buffer: an unaligned one is copied first.
  const aligned = bytes.byteOffset % 4 === 0 ? bytes : new Uint8Array(bytes)
  const words = new Uint32Array(aligned.buffer, aligned.byteOffset, aligned.byteLength / 4)
  for (let i = 0; i < words.length; i++) mix(words[i] ?? 0)
  for (let i = 0; i < text.length; i++) mix(text.charCodeAt(i))
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16)
}

/** What the checksum covers besides the fields: the document's parts that are not bookkeeping. */
const coveredText = (study: string, summary: unknown, run: unknown, finishedAt: string) =>
  JSON.stringify([study, finishedAt, summary, run])

/** The arrays packed one after another, each 8-byte aligned, and where each lies. */
const pack = (arrays: KeptFields["arrays"]) => {
  const entries = Object.entries(arrays).map(([name, array]) => ({
    name,
    array,
    dtype: dtypeOf(array),
  }))
  let at = 0
  const placed = entries.map((e) => {
    const offset = at
    at = align8(at + e.array.byteLength)
    return { ...e, offset }
  })
  const bytes = new Uint8Array(at)
  for (const p of placed)
    bytes.set(new Uint8Array(p.array.buffer, p.array.byteOffset, p.array.byteLength), p.offset)
  return {
    bytes,
    entries: placed.map((p) => ({
      name: p.name,
      dtype: p.dtype,
      length: p.array.length,
      offset: p.offset,
    })),
  }
}

/**
 * Write `results` beside the study at `studyPath`. Nothing is written for a run whose fields were
 * let go; the study's own file is never touched.
 */
export const writeKeptResults = async (
  core: Core,
  studyPath: string,
  results: RunResults,
): Promise<Outcome<void>> => {
  const fields = results.solved.keep()
  if (fields === null) return Result.void
  const dir = resultsDirOf(studyPath)
  const paths = core.platform.path
  const { bytes, entries } = pack(fields.arrays)
  const study = serializeStudy(forFile(core, results.study, studyPath))
  const summary = Schema.encodeSync(ResultSummarySchema)(results.solved.summary)
  const finishedAt = results.solved.snapshot.finishedAt
  const document = {
    format: FORMAT,
    version: 1,
    study,
    finishedAt,
    summary,
    run: fields.document,
    arrays: entries,
    bytes: bytes.byteLength,
    checksum: checksumOf(bytes, coveredText(study, summary, fields.document, finishedAt)),
  }
  const written = await writeBytesAtomically(core, paths.join(dir, FIELDS), bytes)
  if (Result.isFailure(written)) return written
  return writeAtomically(core, paths.join(dir, DOCUMENT), `${JSON.stringify(document)}\n`)
}

/** The kept run's document, where its verdict is: `results.json` in a study's results folder. */
export const keptDocumentOf = (studyPath: string): string =>
  `${resultsDirOf(studyPath)}/${DOCUMENT}`

/**
 * What the projects list shows of a kept run, from its document alone (the fields are not read
 * or checked: opening the study does that). Null when the document is not one.
 */
export const keptRunBrief = (
  text: string,
): {
  readonly summary: ResultSummary
  readonly study: Study
  readonly finishedAt: string
} | null => {
  const json = Result.try(() => JSON.parse(text) as unknown)
  if (Result.isFailure(json)) return null
  const doc = Schema.decodeUnknownOption(ResultsFileSchema)(json.success)
  if (doc._tag === "None") return null
  const summary = Schema.decodeUnknownOption(ResultSummarySchema)(doc.value.summary)
  const study = parseStudy(doc.value.study)
  if (summary._tag === "None" || Result.isFailure(study)) return null
  // The part is not loaded here, so a run that never said how far it moves shows no verdict.
  return {
    summary: judgedAgain(summary.value, {
      analysis: study.success.analysis,
      partSize: null,
    }),
    study: study.success,
    finishedAt: doc.value.finishedAt,
  }
}

/** A kept run read back and checked, its study attached to the part opened now. */
interface StoredRun {
  /** The study it solved, on the part as it is loaded now. */
  readonly study: Study
  /**
   * The sha256 of the part it solved, as the results file recorded it. `study` is on the part as
   * loaded now, so only this says whether the run was made on that part.
   */
  readonly solvedPart: string | null
  readonly summary: ResultSummary
  readonly finishedAt: string
  readonly fields: KeptFields
  /** The tools installed here match the ones that solved it (toolsMatch). */
  readonly onTheseTools: boolean
}

/** What was found beside a study file. */
export type KeptRead =
  | { readonly kind: "none" }
  | { readonly kind: "unusable"; readonly note: string }
  | { readonly kind: "read"; readonly run: StoredRun }

const NONE: KeptRead = { kind: "none" }

const RERUN = "Run the study again to see results."

const noteFor = (why: string): string =>
  `The saved results of this study ${why}, so they were not used. ${RERUN}`

const DAMAGED = noteFor("could not be read (the file is damaged or incomplete)")

const damaged = (): KeptRead => ({ kind: "unusable", note: DAMAGED })

/** The arrays the document places in `bytes`; null when one does not fit. */
const unpack = (
  bytes: Uint8Array,
  entries: typeof ResultsFileSchema.Type.arrays,
): Record<string, KeptArray> | null => {
  const arrays: Record<string, KeptArray> = {}
  for (const e of entries) {
    const size = e.length * BYTES[e.dtype]
    if (e.offset % 8 !== 0 || e.offset + size > bytes.byteLength) return null
    // A copy, so each array owns an aligned buffer of its own (a Node Buffer's slice is a view).
    const own = new Uint8Array(bytes.subarray(e.offset, e.offset + size)).buffer
    arrays[e.name] = new ARRAYS[e.dtype](own)
  }
  return arrays
}

/** What a file read gives, or null when it fails (missing, unreadable). */
const read = <A>(effect: Effect.Effect<A, unknown>): Promise<A | null> =>
  Effect.runPromise(Effect.result(effect)).then((r) => (Result.isSuccess(r) ? r.success : null))

/**
 * The run kept beside `studyPath`, checked whole. `attach` puts a study read from the file on the
 * part as it is loaded now; null when the part did not load.
 */
export const readKeptResults = async (
  core: Core,
  studyPath: string,
  attach: ((study: Study) => Study) | null,
): Promise<KeptRead> => {
  const { files, path } = core.platform
  const dir = resultsDirOf(studyPath)
  const text = await read(files.readFileString(path.join(dir, DOCUMENT), "utf8"))
  // No document: nothing was kept (a study never run, or only its fields were written).
  if (text === null) return NONE
  const json = Result.try(() => JSON.parse(text) as unknown)
  if (Result.isFailure(json)) return damaged()
  const file = decodeOrError(ResultsFileSchema, json.success, {
    what: dir,
    code: "StudyFileInvalid",
  })
  if (Result.isFailure(file)) return damaged()
  const doc = file.success
  const bytes = await read(files.readFile(path.join(dir, FIELDS)))
  if (bytes === null || bytes.byteLength !== doc.bytes || bytes.byteLength % 4 !== 0)
    return damaged()
  if (
    checksumOf(bytes, coveredText(doc.study, doc.summary, doc.run, doc.finishedAt)) !== doc.checksum
  )
    return damaged()
  const arrays = unpack(bytes, doc.arrays)
  if (arrays === null) return damaged()
  const summary = decodeOrError(ResultSummarySchema, doc.summary, {
    what: dir,
    code: "StudyFileInvalid",
  })
  if (Result.isFailure(summary)) return damaged()
  const solved = parseStudy(doc.study, dir)
  if (Result.isFailure(solved)) return damaged()
  if (attach === null)
    return { kind: "unusable", note: noteFor("need its part, which did not open") }
  const installed = await Effect.runPromise(core.platform.solver.toolVersions)
  return {
    kind: "read",
    run: {
      study: attach(solved.success),
      solvedPart: shaOf(solved.success),
      summary: summary.success,
      finishedAt: doc.finishedAt,
      fields: { document: doc.run, arrays },
      onTheseTools: toolsMatch(summary.success.run.toolchain, installed),
    },
  }
}

const shaOf = (study: Study): string | null =>
  study.geometry.status === "none" ? null : study.geometry.source.sha256

/**
 * The results state a study opens with: the kept run published again, current when it solved this
 * very setup and out of date otherwise; or none, with the reason when there was a run to read.
 */
export const restoredResults = (core: Core, kept: KeptRead, present: Study): ResultsState => {
  if (kept.kind === "none") return NO_RESULTS
  if (kept.kind === "unusable") return { state: "none", note: kept.note }
  const { run } = kept
  const part = core.assets.of(present)
  if (part === undefined || run.solvedPart !== shaOf(present))
    return { state: "none", note: noteFor("were made on another version of its part") }
  const ready = readyStudy(run.study)
  if (ready === null) return { state: "none", note: DAMAGED }
  const solved = core.platform.solver.restore({
    ready,
    part,
    summary: judgedAgain(run.summary, {
      analysis: run.study.analysis,
      partSize: ready.geometry.diagonal,
    }),
    finishedAt: run.finishedAt,
    fields: run.fields,
  })
  if (Result.isFailure(solved)) return { state: "none", note: DAMAGED }
  // The same setup: the results are this study's, current. Otherwise they stay the solved study's.
  const study = setupKey(run.study) === setupKey(present) ? present : run.study
  return {
    state: "fresh",
    results: { study, solved: solved.success, onTheseTools: run.onTheseTools },
  }
}

/**
 * After a run: keep its results beside the study's file, when it has one and `author` may write
 * there (an agent may not write next to a study it opened from elsewhere). A failed write only
 * means the results are not kept; they are still the session's.
 */
export const keepWithStudy = async (core: Core, author: Author): Promise<void> => {
  const file = fileOf(core.file)
  const results = keptResults(core.results)
  if (file === null || results === null) return
  const dir = await resolveWrite(core, resultsDirOf(file.path), author)
  if (Result.isFailure(dir)) return
  await writeKeptResults(core, file.path, results)
}
