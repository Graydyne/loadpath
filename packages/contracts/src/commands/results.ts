import { Schema } from "effect"
import { Vec3Schema } from "../geometry"
import { SelectorSchema } from "../selector"

/* Reading a run's results: the summary, probes and rendered pictures. */

export const ResultsSummarySchema = Schema.Struct({ cmd: Schema.Literal("results.summary") })

export const RESULT_FIELDS = ["vonMises", "displacement", "safetyFactor"] as const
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

export const RENDER_FIELDS = ["vonMises", "displacement", "safetyFactor", "mesh", "setup"] as const
export const RENDER_VIEWS = ["iso", "+X", "-X", "+Y", "-Y", "+Z", "-Z"] as const
export const RENDER_THEMES = ["dark", "light"] as const
export const RENDER_FRAMES = ["part", "weakest"] as const

export const ResultsRenderSchema = Schema.Struct({
  cmd: Schema.Literal("results.render"),
  field: Schema.Literals(RENDER_FIELDS).annotate({
    description:
      '"setup" shows supports and loads; "mesh" the elements; others are result contours.',
  }),
  view: Schema.optionalKey(
    Schema.Literals(RENDER_VIEWS).annotate({
      description: 'Camera: "iso" (default) or looking along an axis.',
    }),
  ),
  deformed: Schema.optionalKey(
    Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0)).annotate({
      description: "Displacement scale for the deformed shape; 0 or omitted draws undeformed.",
    }),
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
})

export type ResultsProbe = typeof ResultsProbeSchema.Type
/** results.probe with a named spot resolved to its point: what a solved run is asked. */
export type PlacedProbe = Omit<ResultsProbe, "at"> & {
  readonly at: Exclude<ResultsProbe["at"], ResultSpot>
}
export type ResultsRender = typeof ResultsRenderSchema.Type
