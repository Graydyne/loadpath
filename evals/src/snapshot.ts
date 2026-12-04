import { readFile } from "node:fs/promises"
import { AuthorSchema, ITEM_KINDS, type StudySnapshot } from "@loadpath/contracts"
import { Result, Schema } from "effect"

/*
 * The part of the final study snapshot the checks read (written by
 * `loadpath mcp --snapshot-out`). Decoding only these fields keeps the evals independent of
 * the rest of the snapshot's shape.
 */

type GeometryStatus = StudySnapshot["geometry"]["status"]

type Unloaded = Exclude<GeometryStatus, "loaded">

/** Every geometry state but "loaded", as contracts' StudySnapshot has them. */
const listed = ["none", "detached"] as const satisfies readonly Unloaded[]
// A state added to contracts and missing from the list makes this a compile error.
const UNLOADED: [Exclude<Unloaded, (typeof listed)[number]>] extends [never]
  ? typeof listed
  : never = listed

const FeatureSchema = Schema.Struct({ name: Schema.String, faces: Schema.Array(Schema.String) })

export const EvalSnapshotSchema = Schema.Struct({
  geometry: Schema.Union([
    Schema.Struct({ status: Schema.Literal("loaded"), features: Schema.Array(FeatureSchema) }),
    Schema.Struct({ status: Schema.Literals(UNLOADED) }),
  ]),
  selections: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      members: Schema.Array(Schema.Struct({ faces: Schema.Array(Schema.String) })),
    }),
  ),
  material: Schema.NullOr(Schema.Struct({ id: Schema.NullOr(Schema.String) })),
  items: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      kind: Schema.Literals(ITEM_KINDS),
      type: Schema.String,
      suppressed: Schema.Boolean,
      createdBy: AuthorSchema,
      faces: Schema.Array(Schema.String),
      command: Schema.Record(Schema.String, Schema.Unknown),
    }),
  ),
  // Only a stress study's criteria have a safety-factor target.
  analysis: Schema.Struct({
    criteria: Schema.Struct({
      targetSafetyFactor: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
    }),
  }),
  history: Schema.Array(Schema.Struct({ author: AuthorSchema })),
  results: Schema.NullOr(
    Schema.Struct({
      stale: Schema.Boolean,
      summary: Schema.Struct({
        status: Schema.String,
        verdict: Schema.Struct({ pass: Schema.NullOr(Schema.Boolean) }),
        quality: Schema.Struct({ badge: Schema.Literals(["green", "amber", "red"]) }),
      }),
    }),
  ),
})
export type EvalSnapshot = typeof EvalSnapshotSchema.Type

export const decodeSnapshot = (value: unknown): Result.Result<EvalSnapshot, string> =>
  Result.mapError(
    Schema.decodeUnknownResult(EvalSnapshotSchema)(value),
    (issue) => `snapshot: ${String(issue)}`,
  )

export const readSnapshot = async (path: string): Promise<Result.Result<EvalSnapshot, string>> => {
  try {
    return decodeSnapshot(JSON.parse(await readFile(path, "utf8")))
  } catch (error) {
    return Result.fail(
      `no study snapshot at ${path}: ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}
