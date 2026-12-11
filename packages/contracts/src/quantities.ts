import {
  type Dimension,
  type ForceQuantity,
  type Quantity,
  type QuantityRange,
  type SignRule,
  dimensionExample,
  dimensionNoun,
  parseForceOrMass,
  parseQuantity,
  parseRange,
  unitsOf,
} from "./units"
import { hasKey, stringCodec } from "./schema-util"

/** Schema for a unit-bearing string ("500 N") that decodes to a {@link Quantity}. */
export const quantitySchema = <D extends Dimension>(
  dimension: D,
  sign: SignRule,
  description?: string,
) =>
  stringCodec<Quantity<D>>({
    identifier: `Quantity.${dimension}`,
    description:
      description ??
      `${capitalise(dimensionNoun(dimension))} with its unit, e.g. "${dimensionExample(dimension)}". Units: ${unitsOf(dimension).join(", ")}.`,
    examples: [dimensionExample(dimension)],
    is: hasKey<Quantity<D>>("text"),
    parse: (s) => parseQuantity(s, dimension, sign),
    format: (q) => q.text,
  })

/** A force magnitude, also accepting a mass ("5 kg") that becomes its weight under 1 g. */
export const ForceOrMassSchema = stringCodec<ForceQuantity>({
  identifier: "Quantity.forceOrMass",
  description:
    'Force magnitude with its unit, e.g. "500 N", "1 kN", "100 lbf". A mass such as "5 kg" is accepted and converted to its weight under standard gravity. Must be positive; the sense comes from `direction`.',
  examples: ["500 N", "5 kg"],
  is: hasKey<ForceQuantity>("mass"),
  parse: (s) => parseForceOrMass(s, "positive"),
  format: (q) => q.text,
})

/**
 * A range of one dimension, as a value (within 0.1%), a band or a comparison. `field` names what a
 * particular field holds, with an example of it, in place of the generic description.
 */
export const rangeSchema = <D extends Dimension>(
  dimension: D,
  field?: { readonly description: string; readonly example: string },
) =>
  stringCodec<QuantityRange<D>>({
    identifier: `Range.${dimension}`,
    description:
      field?.description ??
      `${capitalise(dimensionNoun(dimension))} to match: exact "${dimensionExample(dimension)}" (within 0.1%), a band "${dimensionExample(dimension)} ± ${dimensionExample(dimension)}", or a comparison "< ${dimensionExample(dimension)}", ">= ${dimensionExample(dimension)}".`,
    examples: [field?.example ?? dimensionExample(dimension)],
    is: hasKey<QuantityRange<D>>("min"),
    parse: (s) => parseRange(s, dimension),
    format: (r) => r.text,
  })

export const LengthSchema = quantitySchema("length", "positive")
export const PressureSchema = quantitySchema(
  "pressure",
  "nonzero",
  'Pressure with its unit, e.g. "2 MPa", "50 psi", "100 kPa". Acts normal to the face; positive pushes into the face, negative pulls (suction).',
)
export const StressSchema = quantitySchema("pressure", "positive")
export const AccelerationSchema = quantitySchema(
  "acceleration",
  "positive",
  'Acceleration magnitude with its unit, e.g. "9.81 m/s^2" or "1 g" (standard gravity). The sense comes from `direction`.',
)
export const DensitySchema = quantitySchema("density", "positive")
export const FrequencySchema = quantitySchema("frequency", "positive")
export const TemperatureSchema = quantitySchema(
  "temperature",
  "any",
  'Temperature with its unit, e.g. "100 °C", "373 K" or "212 °F"; stored in °C.',
)

/** A force magnitude only (no mass): connector preloads and reactions. */
export const ForceSchema = quantitySchema("force", "positive")
/** A moment's magnitude: the sense comes from the axis or direction beside it. */
export const MomentSchema = quantitySchema(
  "moment",
  "positive",
  'Moment magnitude with its unit, e.g. "35 N*m", "300 lbf*in". The sense comes from the axis.',
)
/** A signed displacement ("-0.2 mm"): a prescribed movement. */
export const DisplacementSchema = quantitySchema(
  "length",
  "any",
  'Displacement with its unit and sign, e.g. "-0.2 mm".',
)
/** A signed rotation ("0.5 deg"): a prescribed turn. */
export const RotationSchema = quantitySchema("angle", "any")
export const StiffnessSchema = quantitySchema("stiffness", "positive")
export const RotationalStiffnessSchema = quantitySchema("rotationalStiffness", "positive")
export const FoundationModulusSchema = quantitySchema("foundationModulus", "positive")
/** A length of time, e.g. "600 s" or "10 min". */
export const DurationSchema = quantitySchema("time", "positive")
export const ConductivitySchema = quantitySchema("thermalConductivity", "positive")
export const ExpansionSchema = quantitySchema("thermalExpansion", "positive")
export const SpecificHeatSchema = quantitySchema("specificHeat", "positive")
export const VelocitySchema = quantitySchema("velocity", "positive")
export const AngularVelocitySchema = quantitySchema("angularVelocity", "positive")

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1)
}
