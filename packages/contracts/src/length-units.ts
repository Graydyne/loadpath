import { Schema } from "effect"

/** The length units a STEP file's lengths can be read in (geometry.import `units`). */
export const LENGTH_UNITS = ["mm", "cm", "m", "in", "ft"] as const
export const LengthUnitSchema = Schema.Literals(LENGTH_UNITS)
export type LengthUnit = typeof LengthUnitSchema.Type

/**
 * The length unit a STEP file says it is in (its ISO 10303-41 unit entity): one Loadpath reads,
 * "other" (micrometres, say), or null when the file names none.
 */
export const DeclaredUnitSchema = Schema.NullOr(Schema.Literals([...LENGTH_UNITS, "other"]))
export type DeclaredUnit = typeof DeclaredUnitSchema.Type

/** Millimetres in one of each unit. */
export const MM_PER_UNIT: Readonly<Record<LengthUnit, number>> = {
  mm: 1,
  cm: 10,
  m: 1000,
  in: 25.4,
  ft: 304.8,
}
