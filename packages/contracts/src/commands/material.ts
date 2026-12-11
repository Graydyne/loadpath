import { Schema } from "effect"
import type { SuggestAnnotations } from "../decode"
import { loadpathError } from "../errors"
import { commandText } from "../fix"
import { FatigueInputSchema } from "../material-fatigue-input"
import { impossibleMaterial } from "../material-sanity"
import { MATERIAL_FAMILIES, MATERIAL_IDS, PlasticCurveSchema, searchMaterials } from "../materials"
import {
  ConductivitySchema,
  DensitySchema,
  ExpansionSchema,
  SpecificHeatSchema,
  StressSchema,
  TemperatureSchema,
  rangeSchema,
} from "../quantities"
import { issueFromError } from "../schema-util"
import { target } from "./shared"

/* material.assign: a library material or a custom one. */

/** A material named in words gets the id it means and the search that lists the others. */
const MATERIAL_ID_HINTS: SuggestAnnotations = {
  suggest: (input: string): string | undefined => searchMaterials(input)[0]?.id,
  fixFor: (input: string): string =>
    `Use the id ${commandText({ cmd: "material.search", query: input })} finds, or give "custom" values.`,
}

/** Which bodies a material is for: whole bodies only; left out, every body without its own. */
const BodiesTarget = Schema.optionalKey(
  target('Bodies to give this material, e.g. "body2". Omit for every body without its own.'),
)

export const MaterialLibrarySchema = Schema.Struct({
  cmd: Schema.Literal("material.assign"),
  material: Schema.Literals(MATERIAL_IDS).annotate({
    description: `A library material id: ${MATERIAL_IDS.join(", ")}.`,
    expected: 'a library material id such as "al-6061-t6"',
    ...MATERIAL_ID_HINTS,
  }),
  target: BodiesTarget,
})

/**
 * The thermal properties a custom or company material may carry (MA-5): what thermal studies,
 * thermal stress and a temperature load need. Each is optional; a study type that needs one it
 * lacks says so before the run (material-needs.ts in the study).
 */
export const THERMAL_MATERIAL_FIELDS = {
  conductivity: Schema.optionalKey(
    ConductivitySchema.annotate({ description: 'Thermal conductivity, e.g. "167 W/(m*K)".' }),
  ),
  expansion: Schema.optionalKey(
    ExpansionSchema.annotate({ description: 'Thermal expansion coefficient, e.g. "23.6e-6 /K".' }),
  ),
  specificHeat: Schema.optionalKey(
    SpecificHeatSchema.annotate({ description: 'Specific heat, e.g. "896 J/(kg*K)".' }),
  ),
  thermalReference: Schema.optionalKey(
    TemperatureSchema.annotate({
      description: 'The temperature these values hold at, e.g. "20 °C" (the default).',
    }),
  ),
} as const

/**
 * A custom material as study files and history store it: every value a command ever accepted,
 * so a study saved before the impossible-value checks still opens (spec 51 S1).
 */
export const StoredCustomMaterialSchema = Schema.Struct({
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
  ultimate: Schema.optionalKey(
    StressSchema.annotate({ description: 'Ultimate tensile strength, e.g. "310 MPa".' }),
  ),
  ...THERMAL_MATERIAL_FIELDS,
  source: Schema.optionalKey(
    Schema.NonEmptyString.annotate({
      description: "Where the values come from, for the report: a specification and its table.",
    }),
  ),
  plastic: Schema.optionalKey(PlasticCurveSchema),
  /** Stress-life data with its own source; a fatigue study needs it, with `ultimate`. */
  fatigue: Schema.optionalKey(FatigueInputSchema),
})
export type CustomMaterial = typeof StoredCustomMaterialSchema.Type
/** A custom material as a command or file writes it: values as typed. */
export type CustomMaterialJson = typeof StoredCustomMaterialSchema.Encoded

/**
 * A custom material as a command takes it: no solid has a density over 23 g/cm³, a modulus over
 * 1200 GPa or a bar wave speed √(E/ρ) over 18 km/s (spec 51 M1 to M3). The refusal names the unit
 * slip and the corrected value; study files decode with StoredCustomMaterialSchema instead.
 */
export const CustomMaterialSchema = StoredCustomMaterialSchema.check(
  Schema.makeFilter((m) => {
    const found = impossibleMaterial(m)
    if (found === null) return undefined
    const fix =
      found.corrected === undefined
        ? `Check the unit of ${found.field}: density in g/cm^3 or kg/m^3, E in GPa or MPa.`
        : `Enter ${JSON.stringify(found.corrected[found.field])} for ${found.field}: ${commandText({ cmd: "material.assign", custom: found.corrected })}.`
    return {
      path: [found.field],
      issue: issueFromError(loadpathError("InvalidCommand", found.message, fix), m),
    }
  }),
)

export const MaterialCustomSchema = Schema.Struct({
  cmd: Schema.Literal("material.assign"),
  custom: CustomMaterialSchema,
  target: BodiesTarget,
})

/** material.assign as study files and history store it (no impossible-value refusal). */
const StoredMaterialCustomSchema = Schema.Struct({
  cmd: Schema.Literal("material.assign"),
  custom: StoredCustomMaterialSchema,
  target: BodiesTarget,
})

export const MaterialAssignSchema = Schema.Union([MaterialLibrarySchema, MaterialCustomSchema])

/** A study file's material: the command that set it, as it was accepted then. */
export const StoredMaterialAssignSchema = Schema.Union([
  MaterialLibrarySchema,
  StoredMaterialCustomSchema,
])

/**
 * This family's setup commands, in the order the command unions list them. The unions also decode
 * history, so they take stored values; a command is decoded on its own first (decodeCommand),
 * with MaterialCustomSchema's refusals.
 */
export const MATERIAL_SETUP = [MaterialLibrarySchema, StoredMaterialCustomSchema] as const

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
