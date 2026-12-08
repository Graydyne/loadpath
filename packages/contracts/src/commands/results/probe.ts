import { Schema } from "effect"
import { Vec3Schema } from "../../geometry"
import { SelectorSchema } from "../../selector"

/* results.probe: values at a point, a spot of the run, or over faces. */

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

export type ResultsProbe = typeof ResultsProbeSchema.Type
/** results.probe with a named spot resolved to its point: what a solved run is asked. */
export type PlacedProbe = Omit<ResultsProbe, "at"> & {
  readonly at: Exclude<ResultsProbe["at"], ResultSpot>
}
