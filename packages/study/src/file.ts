import {
  type Author,
  type HistoryEntry,
  type MutatingCommand,
  AuthorSchema,
  BearingLoadSchema,
  FACE_KINDS,
  FaceIdSchema,
  ForceLoadSchema,
  GravityLoadSchema,
  HistoryEntrySchema,
  ItemIdSchema,
  LengthSchema,
  type LoadpathError,
  MaterialAssignSchema,
  MeshRefineSchema,
  MeshSizeSchema,
  PressureLoadSchema,
  RemoteLoadSchema,
  SelectorSchema,
  SupportAddSchema,
  Vec3Schema,
  decodeOrError,
  isRecord,
  loadpathError,
} from "@loadpath/contracts"
import { Result, Schema } from "effect"
import { materialFrom } from "./apply"
import { describeCommand } from "./describe"
import type { FaceRef, Item, Member, NonEmpty, Recorded, Study, Target } from "./model"

/*
 * `<name>.loadpath.json`: pretty-printed, 2-space indent, keys in the order of the schemas below,
 * arrays in creation order, timestamps only in history. Items store the command that created
 * them (as the author wrote it) plus their resolved faces with fingerprints for re-matching.
 */

export const STUDY_FORMAT = "loadpath.study"
export const STUDY_FORMAT_VERSION = 1

const FaceRefFile = Schema.Struct({
  id: FaceIdSchema,
  fingerprint: Schema.String,
  kind: Schema.Literals(FACE_KINDS),
  area: Schema.Finite,
  centroid: Vec3Schema,
  normal: Schema.optionalKey(Vec3Schema),
  radius: Schema.optionalKey(Schema.Finite),
})

const TargetFile = Schema.Struct({
  selector: SelectorSchema,
  status: Schema.Literals(["ok", "needs-confirmation", "lost"]),
  members: Schema.NonEmptyArray(
    Schema.Struct({ label: Schema.String, faces: Schema.NonEmptyArray(FaceRefFile) }),
  ),
})

const itemFields = <C extends Schema.Top, T extends Schema.Top>(command: C, target: T) => ({
  id: ItemIdSchema,
  command,
  target,
  suppressed: Schema.Boolean,
  createdBy: AuthorSchema,
})

const LoadFile = Schema.Union([
  Schema.Struct(
    itemFields(
      Schema.Union([ForceLoadSchema, PressureLoadSchema, BearingLoadSchema, RemoteLoadSchema]),
      TargetFile,
    ),
  ),
  Schema.Struct(itemFields(GravityLoadSchema, Schema.Null)),
])

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

export const StudyFileSchema = Schema.Struct({
  format: Schema.Literal(STUDY_FORMAT),
  version: Schema.Literal(STUDY_FORMAT_VERSION),
  name: Schema.NullOr(Schema.String),
  geometry: Schema.NullOr(
    Schema.Struct({
      kind: Schema.Literals(["step", "solidcraft"]),
      path: Schema.String,
      sha256: Schema.String,
    }),
  ),
  selections: Schema.Array(Schema.Struct({ name: Schema.String, target: TargetFile })),
  material: Schema.NullOr(MaterialAssignSchema),
  supports: Schema.Array(Schema.Struct(itemFields(SupportAddSchema, TargetFile))),
  loads: Schema.Array(LoadFile),
  mesh: Schema.Struct({
    size: MeshSizeSchema,
    refinements: Schema.Array(Schema.Struct(itemFields(MeshRefineSchema, TargetFile))),
  }),
  criteria: Schema.Struct({
    targetSafetyFactor: Schema.NullOr(Schema.Finite),
    maxDisplacement: Schema.NullOr(LengthSchema),
  }),
  counters: Schema.Struct({ support: Count, load: Count, refine: Count }),
  history: Schema.Array(HistoryEntrySchema),
})
type StudyFile = typeof StudyFileSchema.Type
type TargetData = typeof TargetFile.Type
type FaceRefData = typeof FaceRefFile.Type

const faceToFile = (ref: FaceRef): FaceRefData => ({
  id: ref.id,
  fingerprint: ref.fingerprint,
  kind: ref.signature.kind,
  area: ref.signature.area,
  centroid: ref.signature.centroid,
  ...(ref.signature.normal === undefined ? {} : { normal: ref.signature.normal }),
  ...(ref.signature.radius === undefined ? {} : { radius: ref.signature.radius }),
})

const faceFromFile = (f: FaceRefData): FaceRef => ({
  id: f.id,
  fingerprint: f.fingerprint,
  signature: {
    kind: f.kind,
    area: f.area,
    centroid: f.centroid,
    ...(f.normal === undefined ? {} : { normal: f.normal }),
    ...(f.radius === undefined ? {} : { radius: f.radius }),
  },
})

const targetToFile = (t: Target): TargetData => ({
  selector: t.selector,
  status: t.status,
  members: t.members.map((m) => ({
    label: m.label,
    faces: m.faces.map(faceToFile),
  })) as unknown as TargetData["members"],
})

const targetFromFile = (t: TargetData): Target => ({
  selector: t.selector,
  status: t.status,
  members: t.members.map((m): Member => ({
    label: m.label,
    faces: m.faces.map(faceFromFile) as unknown as NonEmpty<FaceRef>,
  })) as unknown as NonEmpty<Member>,
})

const itemMeta = (item: Item) => ({
  id: item.id,
  suppressed: item.suppressed,
  createdBy: item.createdBy,
})

const toFile = (study: Study): StudyFile => ({
  format: STUDY_FORMAT,
  version: STUDY_FORMAT_VERSION,
  name: study.name,
  geometry: study.geometry.status === "none" ? null : study.geometry.source,
  selections: study.selections.map((s) => ({ name: s.name, target: targetToFile(s.target) })),
  material: study.material?.command ?? null,
  supports: study.supports.map((s) => ({
    ...itemMeta(s),
    command: s.command,
    target: targetToFile(s.target),
  })),
  loads: study.loads.map((l) =>
    l.target === null
      ? { ...itemMeta(l), command: l.command, target: null }
      : { ...itemMeta(l), command: l.command, target: targetToFile(l.target) },
  ),
  mesh: {
    size: study.mesh.size,
    refinements: study.mesh.refinements.map((r) => ({
      ...itemMeta(r),
      command: r.command,
      target: targetToFile(r.target),
    })),
  },
  criteria: study.criteria,
  counters: study.counters,
  history: study.history,
})

/** Serialise a study to the text of a *.loadpath.json file. Same study, same bytes. */
export const serializeStudy = (study: Study): string =>
  `${JSON.stringify(Schema.encodeSync(StudyFileSchema)(toFile(study)), null, 2)}\n`

const fileError = (what: string, message: string, fix: string): LoadpathError =>
  loadpathError("StudyFileInvalid", `${what}: ${message}`, fix)

const checkIds = (file: StudyFile, what: string): Result.Result<StudyFile, LoadpathError> => {
  const lists = [
    { kind: "support" as const, ids: file.supports.map((s) => s.id) },
    { kind: "load" as const, ids: file.loads.map((l) => l.id) },
    { kind: "refine" as const, ids: file.mesh.refinements.map((r) => r.id) },
  ]
  for (const { kind, ids } of lists) {
    const misplaced = ids.find((id) => !id.startsWith(`${kind}-`))
    if (misplaced !== undefined) {
      return Result.fail(
        fileError(
          what,
          `item "${misplaced}" is in the ${kind} list.`,
          `Move it to the right list or give it a "${kind}-N" id.`,
        ),
      )
    }
    const duplicate = ids.find((id, i) => ids.indexOf(id) !== i)
    if (duplicate !== undefined) {
      return Result.fail(
        fileError(what, `item id "${duplicate}" appears twice.`, "Give each item a unique id."),
      )
    }
    const highest = Math.max(0, ...ids.map((id) => Number(id.slice(kind.length + 1))))
    if (highest > file.counters[kind]) {
      return Result.fail(
        fileError(
          what,
          `counters.${kind} is ${file.counters[kind]} but item ${kind}-${highest} exists.`,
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
  history: readonly HistoryEntry[],
  test: (cmd: MutatingCommand) => boolean,
): Author => history.findLast((e) => test(e.cmd))?.author ?? UNRECORDED

const fromFile = (file: StudyFile): Study => ({
  name: file.name,
  geometry:
    file.geometry === null ? { status: "none" } : { status: "detached", source: file.geometry },
  selections: file.selections.map((s) => ({
    name: s.name,
    target: targetFromFile(s.target),
    createdBy: lastAuthor(file.history, (c) => c.cmd === "selection.name" && c.name === s.name),
  })),
  material:
    file.material === null
      ? null
      : materialFrom(
          file.material,
          lastAuthor(file.history, (c) => c.cmd === "material.assign"),
        ),
  supports: file.supports.map((s) => ({ ...s, kind: "support", target: targetFromFile(s.target) })),
  loads: file.loads.map((l) =>
    l.target === null
      ? {
          id: l.id,
          suppressed: l.suppressed,
          createdBy: l.createdBy,
          kind: "load",
          command: l.command,
          target: null,
        }
      : {
          id: l.id,
          suppressed: l.suppressed,
          createdBy: l.createdBy,
          kind: "load",
          command: l.command,
          target: targetFromFile(l.target),
        },
  ) as Study["loads"],
  mesh: {
    size: file.mesh.size,
    refinements: file.mesh.refinements.map((r) => ({
      ...r,
      kind: "refine",
      target: targetFromFile(r.target),
    })),
  },
  criteria: file.criteria,
  counters: file.counters,
  history: file.history.map((e): Recorded => ({
    ...e,
    sentence: e.sentence ?? describeCommand(e.cmd),
  })),
})

/**
 * Parse the text of a *.loadpath.json file. The geometry comes back "detached": call
 * `attachGeometry` with the re-imported index to re-match selections. Errors say what is wrong
 * and where.
 */
export const parseStudy = (
  text: string,
  fileName = "study file",
): Result.Result<Study, LoadpathError> => {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (e) {
    return Result.fail(
      fileError(
        fileName,
        `not valid JSON (${e instanceof Error ? e.message : String(e)}).`,
        "Fix the JSON syntax at the reported position, or restore the file from version control.",
      ),
    )
  }
  if (!isRecord(json) || json["format"] !== STUDY_FORMAT) {
    return Result.fail(
      fileError(
        fileName,
        `not a Loadpath study (expected "format": "${STUDY_FORMAT}").`,
        "Open a *.loadpath.json file saved by Loadpath.",
      ),
    )
  }
  const version = json["version"]
  if (typeof version === "number" && version > STUDY_FORMAT_VERSION) {
    return Result.fail(
      fileError(
        fileName,
        `written by a newer Loadpath (format version ${version}); this version reads format version ${STUDY_FORMAT_VERSION}.`,
        "Update Loadpath to open this file.",
      ),
    )
  }
  return Result.map(
    Result.flatMap(
      decodeOrError(StudyFileSchema, json, { what: fileName, code: "StudyFileInvalid" }),
      (file) => checkIds(file, fileName),
    ),
    fromFile,
  )
}
