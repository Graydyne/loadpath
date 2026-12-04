import { Schema } from "effect"
import { MATERIAL_IDS } from "../materials"
import { DensitySchema, StressSchema } from "../quantities"

/* material.assign: a library material or a custom one. */

export const MaterialLibrarySchema = Schema.Struct({
  cmd: Schema.Literal("material.assign"),
  material: Schema.Literals(MATERIAL_IDS).annotate({
    description: `A library material id: ${MATERIAL_IDS.join(", ")}.`,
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
