import { Schema } from "effect"
import { ClipSchema, type PlacedClip } from "./clip"

/* results.render: a picture of a result, the mesh or the setup. */

/**
 * The plots a run can draw: a static solve's (principalMax is P1, largest, tension; principalMin
 * P3; plasticStrain, the equivalent plastic strain of a run with plasticity), a heat solve's
 * (temperature, °C; heatFlux, the flux's magnitude, W/m²) and a fatigue study's damage (Miner's
 * sum of its required cycles). Which of them a study has depends on its type (ANALYSIS_FIELDS)
 * and, for plastic strain, on its settings.
 */
export const RESULT_FIELDS = [
  "vonMises",
  "displacement",
  "safetyFactor",
  "error",
  "principalMax",
  "principalMin",
  "plasticStrain",
  "damage",
  "temperature",
  "heatFlux",
] as const
export type ResultField = (typeof RESULT_FIELDS)[number]

export const RENDER_FIELDS = [...RESULT_FIELDS, "mesh", "meshQuality", "setup"] as const

/**
 * How a stress plot shows von Mises: "averaged" nodal stress (each node the mean of the elements
 * meeting there; every reported number), or "element": each element's own stress at the node, the
 * largest of them, never below the averaged value.
 */
export const STRESS_MODES = ["averaged", "element"] as const
export type StressMode = (typeof STRESS_MODES)[number]

/**
 * How far the deformed shape is drawn: "auto" draws the largest displacement at 8% of the part's
 * diagonal; a number is the factor itself, 1 the true scale.
 */
export type DeformScale = "auto" | number
export const DeformScaleSchema: Schema.Codec<DeformScale> = Schema.Union([
  Schema.Literal("auto"),
  Schema.Finite.check(Schema.isGreaterThan(0)),
])

/**
 * A plot's legend range: "auto" spans the trusted values; "limit" ends the scale at the
 * material's yield (stress; ±yield for principal stress) or at the target (safety factor); or
 * a min and max of your own, either one alone keeping the other automatic.
 */
export type LegendRangeSetting = "auto" | "limit" | { readonly min?: number; readonly max?: number }
export const LegendRangeSchema: Schema.Codec<LegendRangeSetting> = Schema.Union([
  Schema.Literals(["auto", "limit"]),
  Schema.Struct({ min: Schema.optionalKey(Schema.Finite), max: Schema.optionalKey(Schema.Finite) })
    .check(
      Schema.makeFilter(
        (r) =>
          r.min === undefined || r.max === undefined || r.min < r.max || "min must be below max.",
      ),
    )
    .annotate({ identifier: "LegendBounds" }),
])

/** The safety-factor plot: a "contour" of values, or "belowTarget": two colours split at the target. */
export const FOS_VIEWS = ["contour", "belowTarget"] as const
export type FosView = (typeof FOS_VIEWS)[number]

/** What an isolate view keeps in colour: the excluded singular spots, everything else dimmed. */
export const ISOLATE_TARGETS = ["singular"] as const
export type IsolateTarget = (typeof ISOLATE_TARGETS)[number]
export const RENDER_VIEWS = ["iso", "+X", "-X", "+Y", "-Y", "+Z", "-Z"] as const
export const RENDER_THEMES = ["dark", "light"] as const
export const RENDER_FRAMES = ["part", "weakest"] as const

/**
 * Comparing the last run with the run before it: "side-by-side" draws both on one legend range
 * and one camera; "difference" draws this run minus the previous one, node by node, which needs
 * the same mesh.
 */
export const COMPARE_MODES = ["side-by-side", "difference"] as const
export type CompareMode = (typeof COMPARE_MODES)[number]

/** Shared by view.set and results.render, so the app and a PNG take the same words. */
export const RANGE_TEXT =
  'Legend range: "auto", "limit" (ends at yield, or the target for safety factor) or {"min", "max"}.'
export const FOS_TEXT =
  'Safety factor as a "contour" or "belowTarget": below the target red, the rest grey.'
export const ISOLATE_TEXT = '"singular" dims all but the excluded sharp-corner spots.'

export const ResultsRenderSchema = Schema.Struct({
  cmd: Schema.Literal("results.render"),
  field: Schema.Literals(RENDER_FIELDS).annotate({
    description:
      '"setup" shows supports and loads; "mesh" the elements; "meshQuality" colours them by quality (mesh.generate first); others are result contours.',
  }),
  view: Schema.optionalKey(
    Schema.Literals(RENDER_VIEWS).annotate({
      description: 'Camera: "iso" (default) or looking along an axis.',
    }),
  ),
  deformed: Schema.optionalKey(
    Schema.Union([
      Schema.Literal("auto"),
      Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)),
    ]).annotate({
      description:
        'Deformed shape: "auto" (largest displacement at 8% of the part size) or a factor, 1 = true scale; 0 or omitted: undeformed.',
    }),
  ),
  undeformed: Schema.optionalKey(
    Schema.Boolean.annotate({
      description: "true outlines the undeformed shape over the deformed one.",
    }),
  ),
  range: Schema.optionalKey(LegendRangeSchema.annotate({ description: RANGE_TEXT })),
  fos: Schema.optionalKey(Schema.Literals(FOS_VIEWS).annotate({ description: FOS_TEXT })),
  isolate: Schema.optionalKey(
    Schema.Literals(ISOLATE_TARGETS).annotate({ description: ISOLATE_TEXT }),
  ),
  width: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 64, maximum: 4096 })).annotate({
      description: "Image width in pixels (default 800).",
    }),
  ),
  height: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 64, maximum: 4096 })).annotate({
      description: "Image height in pixels (default 600).",
    }),
  ),
  theme: Schema.optionalKey(
    Schema.Literals(RENDER_THEMES).annotate({
      description: 'Background, as the app\'s themes: "dark" (default) or "light".',
    }),
  ),
  frame: Schema.optionalKey(
    Schema.Literals(RENDER_FRAMES).annotate({
      description:
        '"part" (default) fits the whole part; "weakest" closes in on the governing point, from the first view that sees it unless view is given.',
    }),
  ),
  clip: Schema.optionalKey(
    ClipSchema.annotate({
      description:
        'A section view of a result or the mesh, the cut face filled from the volume field: {"normal": "+Z", "at": 10}, {"through": "weakest", "normal": "+Y"}, {"through": "face.top"}.',
    }),
  ),
  stress: Schema.optionalKey(
    Schema.Literals(STRESS_MODES).annotate({
      description: 'vonMises only: "averaged" (default) or "element" (unaveraged).',
    }),
  ),
  compare: Schema.optionalKey(
    Schema.Literals(COMPARE_MODES).annotate({
      description:
        'With the previous run: "side-by-side" (one legend range, one camera, each run\'s verdict) or "difference" (this run minus the previous; same mesh only).',
    }),
  ),
}).check(
  Schema.makeFilter(
    (r) =>
      r.clip === undefined ||
      r.field !== "setup" ||
      'clip cuts a solved result: draw "vonMises", "displacement", "safetyFactor" or "mesh" with it, not "setup".',
  ),
  Schema.makeFilter(
    (r) =>
      r.stress === undefined ||
      r.field === "vonMises" ||
      `stress chooses how von Mises is shown: use it with field "vonMises", not "${r.field}".`,
  ),
  Schema.makeFilter(
    (r) =>
      r.fos === undefined ||
      r.field === "safetyFactor" ||
      `fos chooses how the safety factor is shown: use it with field "safetyFactor", not "${r.field}".`,
  ),
  Schema.makeFilter(
    (r) =>
      r.compare === undefined ||
      r.field === "vonMises" ||
      r.field === "displacement" ||
      r.field === "safetyFactor" ||
      `compare draws a result of two runs: use field "vonMises", "displacement" or "safetyFactor", not "${r.field}".`,
  ),
)

export type ResultsRender = typeof ResultsRenderSchema.Type
/** results.render with its section placed (a spot or face resolved to a point): what a run draws. */
export type PlacedRender = Omit<ResultsRender, "clip"> & { readonly clip?: PlacedClip }
