import { readFile } from "node:fs/promises"
import {
  AuthorSchema,
  ITEM_KINDS,
  type StudySnapshot,
  ToolchainStampSchema,
} from "@loadpath/contracts"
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
  mesh: Schema.Struct({ size: Schema.String }),
  // Only a stress study's criteria have a safety-factor target or a displacement limit.
  analysis: Schema.Struct({
    type: Schema.String,
    criteria: Schema.Struct({
      targetSafetyFactor: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
      maxDisplacement: Schema.optionalKey(
        Schema.NullOr(Schema.Struct({ value: Schema.Finite, text: Schema.String })),
      ),
      // A fatigue study's required life.
      minLife: Schema.optionalKey(
        Schema.NullOr(Schema.Struct({ value: Schema.Finite, text: Schema.String })),
      ),
      // A heat study's limit on the hottest point, °C.
      maxTemperature: Schema.optionalKey(
        Schema.NullOr(Schema.Struct({ value: Schema.Finite, text: Schema.String })),
      ),
      noSeparation: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
    }),
    // A static study's nonlinear switches; absent on a linear one.
    nonlinear: Schema.optionalKey(
      Schema.Struct({ plasticity: Schema.Boolean, unload: Schema.Boolean }),
    ),
  }),
  history: Schema.Array(Schema.Struct({ author: AuthorSchema })),
  results: Schema.NullOr(
    Schema.Struct({
      stale: Schema.Boolean,
      summary: Schema.Struct({
        status: Schema.String,
        verdict: Schema.Struct({
          outcome: Schema.String,
          pass: Schema.NullOr(Schema.Boolean),
        }),
        // The tools that solved it; absent in runs recorded before summaries carried them.
        run: Schema.optionalKey(Schema.Struct({ toolchain: ToolchainStampSchema })),
        quality: Schema.Struct({ badge: Schema.Literals(["green", "amber", "red"]) }),
        // A static summary's peaks; other analyses have none.
        peaks: Schema.optionalKey(
          Schema.Struct({
            vonMises: Schema.Struct({ value: Schema.NullOr(Schema.Finite) }),
            displacement: Schema.Struct({ value: Schema.NullOr(Schema.Finite) }),
            safetyFactor: Schema.Struct({ min: Schema.NullOr(Schema.Finite) }),
          }),
        ),
        // A nonlinear run's plastic strain and what unloading left.
        nonlinear: Schema.optionalKey(
          Schema.Struct({
            plasticStrain: Schema.NullOr(
              Schema.Struct({ peak: Schema.NullOr(Schema.Struct({ value: Schema.Finite })) }),
            ),
            unloaded: Schema.NullOr(
              Schema.Struct({ permanentSet: Schema.Struct({ value: Schema.Finite }) }),
            ),
          }),
        ),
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
