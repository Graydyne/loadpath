import { Schema } from "effect"
import type { SuggestAnnotations } from "../decode"
import { commandText } from "../fix"
import { MATERIAL_FAMILIES, MATERIAL_IDS, searchMaterials } from "../materials"
import { DensitySchema, StressSchema, rangeSchema } from "../quantities"

/* material.assign: a library material or a custom one. */

/** A material named in words gets the id it means and the search that lists the others. */
const MATERIAL_ID_HINTS: SuggestAnnotations = {
  suggest: (input: string): string | undefined => searchMaterials(input)[0]?.id,
  fixFor: (input: string): string =>
    `Use the id ${commandText({ cmd: "material.search", query: input })} finds, or give "custom" values.`,
}

export const MaterialLibrarySchema = Schema.Struct({
  cmd: Schema.Literal("material.assign"),
  material: Schema.Literals(MATERIAL_IDS).annotate({
    description: `A library material id: ${MATERIAL_IDS.join(", ")}.`,
    expected: 'a library material id such as "al-6061-t6"',
    ...MATERIAL_ID_HINTS,
  }),
})

export const CustomMaterialSchema = Schema.Struct({
  name: Schema.NonEmptyString.annotate({ description: 'Material name, e.g. "Delrin".' }),
  E: StressSchema.annotate({ description: 'Young\'s modulus, e.g. "69 GPa".' }),
  nu: Schema.Finite.check(
    Schema.isBetween({ minimum: 0, maximum: 0.5, exclusiveMaximum: true }),
  ).annotate({
    description: "Poisson's ratio, 0 ≤ nu < 0.5 (unitless), e.g. 0.33.",
  }),
  density: DensitySchema.annotate({ description: 'Density, e.g. "2.7 g/cm^3".' }),
  yield: Schema.optionalKey(
    StressSchema.annotate({
      description: 'Tensile yield strength, e.g. "276 MPa". Needed for a safety factor.',
    }),
  ),
  printed: Schema.optionalKey(
    Schema.Boolean.annotate({
      description: "True for 3D-printed parts: the verdict then warns that layers are weaker.",
    }),
  ),
})
export type CustomMaterial = typeof CustomMaterialSchema.Type

export const MaterialCustomSchema = Schema.Struct({
  cmd: Schema.Literal("material.assign"),
  custom: CustomMaterialSchema,
})

export const MaterialAssignSchema = Schema.Union([MaterialLibrarySchema, MaterialCustomSchema])

/** This family's setup commands, in the order the command unions list them. */
export const MATERIAL_SETUP = [MaterialLibrarySchema, MaterialCustomSchema] as const

export type MaterialAssign = typeof MaterialAssignSchema.Type

/*
 * material.search: the library materials that meet every criterion given, so an agent can pick
 * one without reading all of them. Each range is a comparison, a band ("300 MPa ± 20 MPa") or a
 * value, as a geometry query's diameter takes it; they arrive here parsed into internal units.
 */

const strength = (description: string, example: string) =>
  Schema.optionalKey(rangeSchema("pressure", { description, example }))

export const MaterialSearchSchema = Schema.Struct({
  cmd: Schema.Literal("material.search"),
  query: Schema.optionalKey(
    Schema.NonEmptyString.annotate({
      description: 'Words of its name, designation or alias: "6061", "stainless 316".',
    }),
  ),
  family: Schema.optionalKey(Schema.Literals(MATERIAL_FAMILIES)),
  yield: strength("Tensile yield strength; no yield point, no match.", ">= 250 MPa"),
  ultimate: strength("Ultimate tensile strength.", "> 500 MPa"),
  E: strength("Young's modulus.", ">= 150 GPa"),
  density: Schema.optionalKey(
    rangeSchema("density", { description: "Density.", example: "< 3 g/cm^3" }),
  ),
})

export type MaterialSearch = typeof MaterialSearchSchema.Type
