import { Schema } from "effect"
import { TargetSelectorSchema } from "../../selector"

/** The two sides of a connection, e.g. ["body1", "body2"] or ["hole3", "pin1.surface"]. */
export const Between = Schema.Tuple([TargetSelectorSchema, TargetSelectorSchema]).annotate({
  description: 'The two sides, e.g. ["body1", "body2"] or ["hole3", "pin1.surface"].',
})

/** Coulomb friction, 0 to 1; absent means frictionless. */
export const Friction = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 })).annotate({
  description: "Coulomb friction coefficient, 0 to 1. Omit for frictionless.",
})
