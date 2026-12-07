import { Schema } from "effect"
import { Vec3Schema } from "../geometry"
import { SelectorSchema } from "../selector"

/* Reading a run's results: the summary, probes and rendered pictures. */

export const ResultsSummarySchema = Schema.Struct({ cmd: Schema.Literal("results.summary") })

/** The plots of a static solve. principalMax is P1 (largest, tension), principalMin P3. */
export const RESULT_FIELDS = [
  "vonMises",
  "displacement",
  "safetyFactor",
  "error",
  "principalMax",
  "principalMin",
] as const
export type ResultField = (typeof RESULT_FIELDS)[number]

/**
 * Named spots of a run's results: "weakest", the governing point (the lowest safety factor, the
 * verdict's place), and "max", the trusted peak stress. Every command that takes a place on the
 * part takes these (view.focus, selection.set, results.probe).
 */
export const RESULT_SPOTS = ["weakest", "max"] as const
export type ResultSpot = (typeof RESULT_SPOTS)[number]

export const ResultsProbeSchema = Schema.Struct({
  cmd: Schema.Literal("results.probe"),
  at: Schema.Union([Vec3Schema, Schema.Literals(RESULT_SPOTS), SelectorSchema]).annotate({
    description:
      "A point [x, y, z] in mm (interpolated), a spot of the run, or a selector (min/max/mean over those faces).",
  }),
  pin: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "true also places a probe marker in the user's app: at the point, or at a selector's peak stress.",
    }),
  ),
})

/** The axis directions a section plane can face: its normal, along one model axis. */
export const CLIP_NORMALS = ["+X", "-X", "+Y", "-Y", "+Z", "-Z"] as const
export type ClipNormal = (typeof CLIP_NORMALS)[number]

const ClipNormalSchema = Schema.Union([Schema.Literals(CLIP_NORMALS), Vec3Schema]).annotate({
  description:
    'Which way the cut face looks: the part on that side of the plane is removed. An axis ("+Z" cuts across Z and shows the face from above) or a vector [x, y, z].',
})

const isVector = (n: unknown): n is readonly [number, number, number] => Array.isArray(n)

/**
 * A section view: the part is cut by a plane, the side `normal` points to is removed, and the cut
 * face is filled from the volume field. The plane passes through `through` (a spot of the last
 * run, a point, or faces: their centre, and a flat face's own plane when `normal` is left out),
 * else at `at` along an axis normal, else through the middle of the part.
 */
const ClipStruct = Schema.Struct({
  normal: Schema.optionalKey(ClipNormalSchema),
  at: Schema.optionalKey(
    Schema.Finite.annotate({
      description:
        "With an axis normal: where the plane crosses that axis, the x, y or z coordinate in mm. Default: the middle of the part.",
    }),
  ),
  through: Schema.optionalKey(
    Schema.Union([Schema.Literals(RESULT_SPOTS), Vec3Schema, SelectorSchema]).annotate({
      description:
        '"weakest" or "max" (a spot of the last run), a point [x, y, z] in mm, or a face ("face.top", a query): the plane passes through it; a flat face gives its own plane when normal is left out.',
    }),
  ),
})
/** Interfaces, so the commands that take a section keep inferred types short enough to emit. */
export interface Clip extends Readonly<typeof ClipStruct.Type> {}
export interface ClipJson extends Readonly<typeof ClipStruct.Encoded> {}

export const ClipSchema: Schema.Codec<Clip, ClipJson> = ClipStruct.check(
  Schema.makeFilter(
    (c) =>
      c.normal !== undefined ||
      (c.through !== undefined &&
        !isVector(c.through) &&
        c.through !== "weakest" &&
        c.through !== "max") ||
      'A section needs a normal ("+Z" or [x, y, z]), unless it passes through a flat face, whose plane it takes.',
  ),
  Schema.makeFilter(
    (c) =>
      c.at === undefined ||
      (c.through === undefined && !isVector(c.normal)) ||
      '"at" places an axis section along its axis; with "through" or a vector normal, leave it out.',
  ),
  Schema.makeFilter(
    (c) =>
      !isVector(c.normal) ||
      Math.hypot(c.normal[0], c.normal[1], c.normal[2]) > 1e-9 ||
      "The section normal [0, 0, 0] has no direction.",
  ),
).annotate({ identifier: "Clip" })

/**
 * A section with its plane worked out (what the session sends the app, and what both renderers
 * cut with): an axis or vector normal, and either `at` on the axis or a point it passes through.
 * `label` says what that point is, in words ("the weakest spot", "the top of the base").
 */
export const PlacedClipSchema = Schema.Struct({
  normal: ClipNormalSchema,
  at: Schema.optionalKey(Schema.Finite),
  through: Schema.optionalKey(Vec3Schema),
  label: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "PlacedClip" })
export type PlacedClip = typeof PlacedClipSchema.Type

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

export type ResultsProbe = typeof ResultsProbeSchema.Type
/** results.probe with a named spot resolved to its point: what a solved run is asked. */
export type PlacedProbe = Omit<ResultsProbe, "at"> & {
  readonly at: Exclude<ResultsProbe["at"], ResultSpot>
}
export type ResultsRender = typeof ResultsRenderSchema.Type
/** results.render with its section placed (a spot or face resolved to a point): what a run draws. */
export type PlacedRender = Omit<ResultsRender, "clip"> & { readonly clip?: PlacedClip }
/** results.list with its section placed: what a run lists. */
export type PlacedList = Omit<ResultsList, "section"> & { readonly section?: PlacedClip }

/** results.compare: the last run against the run before it, which the session keeps. */
export const ResultsCompareSchema = Schema.Struct({ cmd: Schema.Literal("results.compare") })
export type ResultsCompare = typeof ResultsCompareSchema.Type

/**
 * What results.export writes: "viewer", one HTML file anyone can open and orbit with no server or
 * network; "vtu", the solved mesh and fields for ParaView; "gif", the deformation looping.
 */
export const RESULT_EXPORT_FORMATS = ["viewer", "vtu", "gif"] as const
export type ResultExportFormat = (typeof RESULT_EXPORT_FORMATS)[number]

/** Each export format's file extension and media type. */
export const RESULT_EXPORT_FILE: {
  readonly [K in ResultExportFormat]: {
    readonly ext: string
    readonly mime: string
    /** What opens the file, in words. */
    readonly opens: string
  }
} = {
  viewer: { ext: ".html", mime: "text/html", opens: "Opens in any web browser, offline." },
  vtu: { ext: ".vtu", mime: "application/xml", opens: "Opens in ParaView or any VTK reader." },
  gif: { ext: ".gif", mime: "image/gif", opens: "Plays in any browser, chat or slide." },
}

/** The export format a file name's extension names, or null when it names none of them. */
export const resultExportFormatOf = (path: string): ResultExportFormat | null =>
  RESULT_EXPORT_FORMATS.find((f) => path.toLowerCase().endsWith(RESULT_EXPORT_FILE[f].ext)) ?? null

/** The result plots an animation can show. */
export const EXPORT_PLOTS = ["vonMises", "displacement", "safetyFactor"] as const

export const ResultsExportSchema = Schema.Struct({
  cmd: Schema.Literal("results.export"),
  format: Schema.Literals(RESULT_EXPORT_FORMATS).annotate({
    description:
      '"viewer": one HTML file with the mesh, fields, legend and verdict, opened in any browser with no server; "vtu": mesh and fields for ParaView; "gif": the deformation as a looping animation.',
  }),
  path: Schema.optionalKey(
    Schema.NonEmptyString.annotate({
      description: 'Output file. Default: "<part>-results.<ext>" in the study folder.',
    }),
  ),
  field: Schema.optionalKey(
    Schema.Literals(EXPORT_PLOTS).annotate({
      description: 'gif only: the plot on the moving part (default "vonMises").',
    }),
  ),
}).check(
  Schema.makeFilter(
    (e) =>
      e.field === undefined ||
      e.format === "gif" ||
      `field chooses the animation's plot; the ${e.format} file has every field. Leave it out.`,
  ),
)
export type ResultsExport = typeof ResultsExportSchema.Type
