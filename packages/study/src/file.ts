import {
  AnalysisSettingsSchema,
  type Author,
  type LoadpathError,
  type MutatingCommand,
  ITEM_KINDS,
  StoredMaterialAssignSchema,
  StandardsStampSchema,
  type StandardsStamp,
  MeshSizeSchema,
  RETIRED_MEDIUM_PRESET,
  UpAxisSchema,
  decodeOrError,
  isRecord,
  loadpathError,
} from "@loadpath/contracts"
import { Result, Schema } from "effect"
import { unsavableError } from "./analysis-kinds"
import { materialFrom } from "./apply"
import { StudyFileV1Schema, migrateV1 } from "./file-v1"
import { StudyFileV2Schema, migrateV2 } from "./file-v2"
import { StudyFileV3Schema, migrateV3 } from "./file-v3"
import {
  CountersSchema,
  ItemSchema,
  type Recorded,
  RecordedSchema,
  type Study,
  type StudyGeometrySource,
  TargetSchema,
  countersOfStored,
  insertItem,
  storedCounters,
} from "./model"

/*
 * `<name>.loadpath.json`: pretty-printed, 2-space indent, keys in the order of the schema below,
 * items in tree order, timestamps only in history. Each item stores the command that created it
 * (as the author wrote it) plus its resolved faces with fingerprints for re-matching. The parts
 * are the model's own schemas, so the file cannot describe a study differently from the model.
 *
 * Version 1 kept supports, loads and refinements in three lists (file-v1.ts); version 2 kept
 * static criteria at the top level (file-v2.ts). Both are migrated on load, oldest first, and
 * saving always writes the current version. Files of any version may name the retired "medium"
 * mesh preset, which is read as "auto" (`retireMedium`).
 */

export const STUDY_FORMAT = "loadpath.study"
export const STUDY_FORMAT_VERSION = 4

/** A body's own material: the bodies (one member each) and the command that set it. */
const BodyMaterialFileSchema = Schema.Struct({
  target: TargetSchema,
  material: StoredMaterialAssignSchema,
})

const StudyFileSchema = Schema.Struct({
  format: Schema.Literal(STUDY_FORMAT),
  version: Schema.Literal(STUDY_FORMAT_VERSION),
  name: Schema.NullOr(Schema.String),
  geometry: Schema.NullOr(
    Schema.Struct({
      kind: Schema.Literals(["step", "solidcraft"]),
      path: Schema.String,
      sha256: Schema.String,
      // Written only for a Y-up part, so a Z-up study's file reads as it always has.
      up: Schema.optionalKey(UpAxisSchema),
    }),
  ),
  selections: Schema.Array(Schema.Struct({ name: Schema.String, target: TargetSchema })),
  materials: Schema.Struct({
    default: Schema.NullOr(StoredMaterialAssignSchema),
    bodies: Schema.Array(BodyMaterialFileSchema),
  }),
  items: Schema.Array(ItemSchema),
  mesh: Schema.Struct({ size: MeshSizeSchema }),
  analysis: AnalysisSettingsSchema,
  counters: CountersSchema,
  history: Schema.Array(RecordedSchema),
  /**
   * The company standards the study was last saved under (loadpath.standards.json): name, version
   * and the file's sha256, so reopening it can say they changed. Written only when standards
   * applied, so a study without them keeps its bytes. Added to version 4 without a bump: Loadpath
   * 0.1.8 and older refuse a file that carries it as an unknown field.
   */
  standards: Schema.optionalKey(StandardsStampSchema),
})
export type StudyFile = typeof StudyFileSchema.Type

const fileSource = ({ up, ...source }: StudyGeometrySource): StudyFile["geometry"] =>
  up === "+Z" ? source : { ...source, up }

const toFile = (study: Study, standards: StandardsStamp | null): StudyFile => ({
  format: STUDY_FORMAT,
  version: STUDY_FORMAT_VERSION,
  name: study.name,
  geometry: study.geometry.status === "none" ? null : fileSource(study.geometry.source),
  selections: study.selections.map((s) => ({ name: s.name, target: s.target })),
  materials: {
    default: study.materials.default?.command ?? null,
    bodies: study.materials.bodies.map((e) => ({ target: e.target, material: e.material.command })),
  },
  items: study.items,
  mesh: study.mesh,
  analysis: study.analysis,
  counters: storedCounters(study.counters),
  history: study.history,
  ...(standards === null ? {} : { standards }),
})

/**
 * Why the study cannot be written as a file another Loadpath will read: its type joins a later
 * file version than this one. Save, autosave and copy ask this first.
 */
export const fileRefusal = (study: Pick<Study, "analysis">): LoadpathError | null =>
  unsavableError(study.analysis, STUDY_FORMAT_VERSION)

/**
 * Serialise a study to the text of a *.loadpath.json file. Same study, same bytes. `standards`:
 * the company standards it is saved under, recorded in the file.
 */
export const serializeStudy = (study: Study, standards: StandardsStamp | null = null): string =>
  `${JSON.stringify(Schema.encodeSync(StudyFileSchema)(toFile(study, standards)), null, 2)}\n`

const StampOnlySchema = Schema.Struct({ standards: Schema.optionalKey(StandardsStampSchema) })

/** The company standards a study file was saved under; null when none, or the file is unreadable. */
export const studyStandardsStamp = (text: string): StandardsStamp | null => {
  try {
    const decoded = Schema.decodeUnknownOption(StampOnlySchema)(JSON.parse(text))
    return decoded._tag === "Some" ? (decoded.value.standards ?? null) : null
  } catch {
    return null
  }
}

const fileError = (what: string, message: string, fix: string): LoadpathError =>
  loadpathError("StudyFileInvalid", `${what}: ${message}`, fix)

const checkIds = (file: StudyFile, what: string): Result.Result<StudyFile, LoadpathError> => {
  const ids = file.items.map((i) => i.id)
  const misplaced = file.items.find((i) => !i.id.startsWith(`${i.kind}-`))
  if (misplaced !== undefined) {
    return Result.fail(
      fileError(
        what,
        `item "${misplaced.id}" is a ${misplaced.kind}.`,
        `Give it a "${misplaced.kind}-N" id.`,
      ),
    )
  }
  const duplicate = ids.find((id, i) => ids.indexOf(id) !== i)
  if (duplicate !== undefined) {
    return Result.fail(
      fileError(what, `item id "${duplicate}" appears twice.`, "Give each item a unique id."),
    )
  }
  const counters = countersOfStored(file.counters)
  for (const kind of ITEM_KINDS) {
    const numbers = file.items
      .filter((i) => i.kind === kind)
      .map((i) => Number(i.id.slice(kind.length + 1)))
    const highest = Math.max(0, ...numbers)
    if (highest > counters[kind]) {
      return Result.fail(
        fileError(
          what,
          `counters.${kind} is ${counters[kind]} but item ${kind}-${highest} exists.`,
          `Set counters.${kind} to at least ${highest}.`,
        ),
      )
    }
  }
  return Result.succeed(file)
}

/** Whoever a hand-written file does not record. */
const UNRECORDED: Author = { kind: "human", name: "study file" }

/**
 * Who made the newest change matching `test`. The material and named sets are not stored with
 * an author; the history (always saved with the study) says who set them.
 */
const lastAuthor = (
  history: readonly Recorded[],
  test: (cmd: MutatingCommand) => boolean,
): Author => history.findLast((e) => test(e.cmd))?.author ?? UNRECORDED

const fromFile = (file: StudyFile): Study => ({
  name: file.name,
  geometry:
    file.geometry === null
      ? { status: "none" }
      : { status: "detached", source: { ...file.geometry, up: file.geometry.up ?? "+Z" } },
  selections: file.selections.map((s) => ({
    ...s,
    createdBy: lastAuthor(file.history, (c) => c.cmd === "selection.name" && c.name === s.name),
  })),
  materials: {
    default:
      file.materials.default === null
        ? null
        : materialFrom(
            file.materials.default,
            lastAuthor(file.history, (c) => c.cmd === "material.assign" && c.target === undefined),
          ),
    bodies: file.materials.bodies.map((e) => ({
      target: e.target,
      material: materialFrom(
        e.material,
        lastAuthor(file.history, (c) => c.cmd === "material.assign" && c.target !== undefined),
      ),
    })),
  },
  items: file.items.reduce(insertItem, []),
  mesh: file.mesh,
  analysis: file.analysis,
  counters: countersOfStored(file.counters),
  history: file.history,
})

const parseJson = (text: string, fileName: string): Result.Result<unknown, LoadpathError> => {
  try {
    return Result.succeed(JSON.parse(text))
  } catch (e) {
    return Result.fail(
      fileError(
        fileName,
        `not valid JSON (${e instanceof Error ? e.message : String(e)}).`,
        "Fix the JSON syntax at the reported position, or restore the file from version control.",
      ),
    )
  }
}

const retiredAsAuto = (size: unknown) => (size === RETIRED_MEDIUM_PRESET ? "auto" : size)

/** "medium" as "auto", the size it always had, wherever a file stores a mesh size. */
const retireMedium = (file: Record<string, unknown>): Record<string, unknown> => {
  const mesh = file["mesh"]
  const history = file["history"]
  return {
    ...file,
    ...(isRecord(mesh) ? { mesh: { ...mesh, size: retiredAsAuto(mesh["size"]) } } : {}),
    ...(Array.isArray(history)
      ? {
          history: history.map((e: unknown) =>
            isRecord(e) && isRecord(e["cmd"]) && e["cmd"]["cmd"] === "mesh.set"
              ? { ...e, cmd: { ...e["cmd"], size: retiredAsAuto(e["cmd"]["size"]) } }
              : e,
          ),
        }
      : {}),
  }
}

/** The file in the current version's shape, from whichever version wrote it. */
const decodeFile = (raw: unknown, fileName: string): Result.Result<StudyFile, LoadpathError> => {
  if (!isRecord(raw) || raw["format"] !== STUDY_FORMAT) {
    return Result.fail(
      fileError(
        fileName,
        `not a Loadpath study (expected "format": "${STUDY_FORMAT}").`,
        "Open a *.loadpath.json file saved by Loadpath.",
      ),
    )
  }
  const version = raw["version"]
  if (typeof version === "number" && version > STUDY_FORMAT_VERSION) {
    return Result.fail(
      fileError(
        fileName,
        `written by a newer Loadpath (format version ${version}); this version reads format version ${STUDY_FORMAT_VERSION}.`,
        "Update Loadpath to open this file.",
      ),
    )
  }
  const json = retireMedium(raw)
  const context = { what: fileName, code: "StudyFileInvalid" } as const
  if (version === 1)
    return Result.map(decodeOrError(StudyFileV1Schema, json, context), (v1) =>
      migrateV3(migrateV2(migrateV1(v1))),
    )
  if (version === 2)
    return Result.map(decodeOrError(StudyFileV2Schema, json, context), (v2) =>
      migrateV3(migrateV2(v2)),
    )
  if (version === 3) return Result.map(decodeOrError(StudyFileV3Schema, json, context), migrateV3)
  return decodeOrError(StudyFileSchema, json, context)
}

/**
 * Parse the text of a *.loadpath.json file of any version. The geometry comes back "detached":
 * call `attachGeometry` with the re-imported index to re-match selections. Errors say what is
 * wrong and where.
 */
export const parseStudy = (
  text: string,
  fileName = "study file",
): Result.Result<Study, LoadpathError> =>
  Result.map(
    Result.flatMap(
      Result.flatMap(parseJson(text, fileName), (json) => decodeFile(json, fileName)),
      (file) => checkIds(file, fileName),
    ),
    fromFile,
  )
