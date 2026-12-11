import { Schema } from "effect"
import { Vec3Schema } from "../../geometry"
import { SelectorSchema } from "../../selector"
import { ClipSchema, type PlacedClip } from "./clip"

/* results.list: a table of result values along a path, over faces or across a section. */

/** The columns results.list can read, each one value per row. */
export const LIST_FIELDS = [
  "vonMises",
  "principalMax",
  "principalMid",
  "principalMin",
  "displacement",
  "displacementX",
  "displacementY",
  "displacementZ",
  "safetyFactor",
  "plasticStrain",
] as const
export type ListField = (typeof LIST_FIELDS)[number]

export const LIST_FORMATS = ["json", "csv"] as const
export type ListFormat = (typeof LIST_FORMATS)[number]

/** Largest number of points along a path, and of rows over faces. */
export const LIST_MAX_POINTS = 501
export const LIST_MAX_ROWS = 20_000

/** A straight line through the part, sampled at evenly spaced points from `from` to `to`. */
export const ListPathSchema = Schema.Struct({
  from: Vec3Schema,
  to: Vec3Schema,
  points: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 2, maximum: LIST_MAX_POINTS })).annotate({
      description: "How many evenly spaced points, both ends included (default 21).",
    }),
  ),
}).annotate({ identifier: "ListPath" })
export type ListPath = typeof ListPathSchema.Type

/**
 * A table of result values: at evenly spaced points along a path (interpolated), or at every node
 * of some faces. Each row says whether its stress is trusted.
 */
export const ResultsListSchema = Schema.Struct({
  cmd: Schema.Literal("results.list"),
  target: Schema.optionalKey(
    SelectorSchema.annotate({ description: "Faces whose nodes are listed, one row per node." }),
  ),
  path: Schema.optionalKey(
    ListPathSchema.annotate({
      description: "A line through the part: [x, y, z] ends in mm, values interpolated.",
    }),
  ),
  section: Schema.optionalKey(
    ClipSchema.annotate({
      description:
        'The cut face of a section, as results.render takes it: one row per point where the plane crosses an element edge, values interpolated. {"through": "weakest", "normal": "+Z"}.',
    }),
  ),
  fields: Schema.optionalKey(
    Schema.NonEmptyArray(Schema.Literals(LIST_FIELDS)).annotate({
      description:
        'Columns after the position, in order (default ["vonMises", "displacement"]). displacement is the magnitude; principalMax is σ1.',
    }),
  ),
  format: Schema.optionalKey(
    Schema.Literals(LIST_FORMATS).annotate({
      description: '"json" (default): columns and rows. "csv": the same table as CSV text.',
    }),
  ),
}).check(
  Schema.makeFilter(
    (l) =>
      [l.target, l.path, l.section].filter((x) => x !== undefined).length === 1 ||
      'results.list takes one of "target", "path" or "section".',
  ),
)

export type ResultsList = typeof ResultsListSchema.Type

/** results.list with its section placed: what a run lists. */
export type PlacedList = Omit<ResultsList, "section"> & { readonly section?: PlacedClip }
