import { Schema } from "effect"
import type { SupportKind } from "./commands/support"
import { FixedDirectionSchema } from "./geometry"
import { MATERIAL_IDS } from "./materials"
import { AccelerationSchema, ForceOrMassSchema, LengthSchema, PressureSchema } from "./quantities"
import { SelectorSchema } from "./selector"

/*
 * What the request asked for, as `study.check` takes it in `expect`. A study can mesh, solve and
 * pass every check while modelling the wrong thing (a load on the wrong hole, a sign flipped, N
 * for kN); given the request's facts, the check reports each mismatch as a problem. Every value
 * is parsed here, at the boundary, with the schemas the setup commands use, so the comparison is
 * between quantities, directions and faces, never strings: "1 kN" is "1000 N", [0, 0, -1] is "-Z".
 */

const on = (description: string) => SelectorSchema.annotate({ description })

/** A total force: matches a force, bearing or remote load, which all apply one. */
const ExpectedForceSchema = Schema.Struct({
  kind: Schema.Literal("force"),
  value: ForceOrMassSchema,
  direction: Schema.optionalKey(FixedDirectionSchema),
  on: Schema.optionalKey(on("Where the force acts.")),
})

const ExpectedPressureSchema = Schema.Struct({
  kind: Schema.Literal("pressure"),
  value: PressureSchema,
  on: Schema.optionalKey(on("The faces under pressure.")),
})

const ExpectedGravitySchema = Schema.Struct({
  kind: Schema.Literal("gravity"),
  value: AccelerationSchema,
  direction: Schema.optionalKey(FixedDirectionSchema),
})

/** One load the request names. `kind` picks the dimension `value` is parsed in. */
export const ExpectedLoadSchema = Schema.Union([
  ExpectedForceSchema,
  ExpectedPressureSchema,
  ExpectedGravitySchema,
]).annotate({ identifier: "ExpectedLoad" })
export type ExpectedLoad = typeof ExpectedLoadSchema.Type
export type ExpectedLoadKind = ExpectedLoad["kind"]

/**
 * How a request says a region is held: the plain fixtures. A request that needs more (a
 * component held, a symmetry plane) names the support itself, so it stays out of this list.
 */
export const HOLD_KINDS = ["fixed", "sliding", "pinned"] as const satisfies readonly SupportKind[]
export type HoldKind = (typeof HOLD_KINDS)[number]

/** One region the request says is held; `kind` only when the request says how. */
export const ExpectedHoldSchema = Schema.Struct({
  on: on("The faces held, matched by the faces they resolve to."),
  kind: Schema.optionalKey(Schema.Literals(HOLD_KINDS)),
}).annotate({ identifier: "ExpectedHold" })
export type ExpectedHold = typeof ExpectedHoldSchema.Type

/**
 * The request's facts. Each key given is checked; a key left out is not. `loads` and `held` are
 * the whole list: a load or support the request does not name is reported too.
 */
export const ExpectationsSchema = Schema.Struct({
  loads: Schema.optionalKey(Schema.Array(ExpectedLoadSchema)),
  held: Schema.optionalKey(Schema.Array(ExpectedHoldSchema)),
  material: Schema.optionalKey(Schema.Literals(MATERIAL_IDS)),
  targetSafetyFactor: Schema.optionalKey(
    Schema.Finite.check(Schema.isGreaterThanOrEqualTo(1)).annotate({
      description: "The safety factor the request asks for, e.g. 2.",
    }),
  ),
  maxDisplacement: Schema.optionalKey(LengthSchema),
})
  .check(
    Schema.makeFilter(
      (e) =>
        Object.keys(e).length > 0 ||
        'expect is empty; give the request\'s facts, e.g. {"material": "al-6061-t6"}.',
    ),
  )
  .annotate({ identifier: "Expectations" })
export type Expectations = typeof ExpectationsSchema.Type
