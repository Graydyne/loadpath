import { Schema } from "effect"
import type { MaterialSearch } from "./commands/material"
import { type LibraryMaterial, MATERIAL_IDS, searchMaterials } from "./materials"
import { type Dimension, type QuantityRange, rangeContains } from "./units"

/*
 * material.search's answer: the library materials that meet every criterion, in library order,
 * with the values an agent weighs when it picks one. Ids and families are plain strings on the
 * wire, so a client keeps reading the answers of a newer session with more materials.
 */

export const FoundMaterialSchema = Schema.Struct({
  /** What material.assign takes. */
  id: Schema.String,
  name: Schema.String,
  family: Schema.String,
  printed: Schema.Boolean,
  /** MPa */
  E: Schema.Finite,
  nu: Schema.Finite,
  /** tonne/mm³ */
  density: Schema.Finite,
  /** MPa; null for a material with no yield point. */
  yield: Schema.NullOr(Schema.Finite),
  yieldBasis: Schema.NullOr(Schema.Literals(["minimum", "typical"])),
  /** MPa */
  ultimate: Schema.Finite,
  /** The sources in one line, e.g. "MIL-HDBK-5J (2003) (minimum strengths)." */
  source: Schema.String,
})
export type FoundMaterial = typeof FoundMaterialSchema.Type

export const MaterialsFoundSchema = Schema.Struct({
  materials: Schema.Array(FoundMaterialSchema),
  /** How many materials the library has, matched or not. */
  librarySize: Schema.Finite,
})
export type MaterialsFound = typeof MaterialsFoundSchema.Type

/** Whether `value` is inside `range`; a missing value is outside every range. */
const within = <D extends Dimension>(
  range: QuantityRange<D> | undefined,
  value: number | null,
): boolean => range === undefined || (value !== null && rangeContains(range, value))

const meets = (m: LibraryMaterial, s: MaterialSearch): boolean =>
  (s.family === undefined || m.family === s.family) &&
  within(s.yield, m.yield) &&
  within(s.ultimate, m.ultimate) &&
  within(s.E, m.E) &&
  within(s.density, m.density)

const found = (m: LibraryMaterial): FoundMaterial => ({
  id: m.id,
  name: m.name,
  family: m.family,
  printed: m.printed,
  E: m.E,
  nu: m.nu,
  density: m.density,
  yield: m.yield,
  yieldBasis: m.yieldBasis,
  ultimate: m.ultimate,
  source: m.source,
})

/** The library materials meeting every criterion of a decoded material.search. */
export const findMaterials = (search: MaterialSearch): MaterialsFound => ({
  materials: searchMaterials(search.query ?? "")
    .filter((m) => meets(m, search))
    .map(found),
  librarySize: MATERIAL_IDS.length,
})
