import { Schema } from "effect"
import { DirectionSchema } from "../direction"
import { FixedDirectionSchema, Vec3Schema } from "../geometry"
import { AccelerationSchema, ForceOrMassSchema, PressureSchema } from "../quantities"
import { OptionalName, supportOrLoadTarget } from "./shared"

/* load.add: one schema per load kind. */

export const ForceLoadSchema = Schema.Struct({
  cmd: Schema.Literal("load.add"),
  kind: Schema.Literal("force"),
  target: supportOrLoadTarget("Faces that share the force (spread by area)."),
  value: ForceOrMassSchema,
  direction: DirectionSchema,
  name: OptionalName,
})

export const PressureLoadSchema = Schema.Struct({
  cmd: Schema.Literal("load.add"),
  kind: Schema.Literal("pressure"),
  target: supportOrLoadTarget("Faces under pressure."),
  value: PressureSchema,
  name: OptionalName,
})

export const GravityLoadSchema = Schema.Struct({
  cmd: Schema.Literal("load.add"),
  kind: Schema.Literal("gravity"),
  value: AccelerationSchema,
  direction: FixedDirectionSchema,
  name: OptionalName,
})

export const BearingLoadSchema = Schema.Struct({
  cmd: Schema.Literal("load.add"),
  kind: Schema.Literal("bearing"),
  target: supportOrLoadTarget("A hole (cylindrical faces) loaded by a pin or bolt."),
  value: ForceOrMassSchema,
  direction: DirectionSchema,
  name: OptionalName,
})

export const RemoteLoadSchema = Schema.Struct({
  cmd: Schema.Literal("load.add"),
  kind: Schema.Literal("remote"),
  target: supportOrLoadTarget("Faces the remote force is transferred through."),
  value: ForceOrMassSchema,
  direction: DirectionSchema,
  point: Vec3Schema.annotate({
    description: "Where the force acts, [x, y, z] in mm; may be off the part (lever arm).",
  }),
  name: OptionalName,
})

export const LOAD_KINDS = ["force", "pressure", "gravity", "bearing", "remote"] as const
export type LoadKind = (typeof LOAD_KINDS)[number]

export const LoadAddSchema = Schema.Union([
  ForceLoadSchema,
  PressureLoadSchema,
  GravityLoadSchema,
  BearingLoadSchema,
  RemoteLoadSchema,
])

/** This family's setup commands, in the order the command unions list them. */
export const LOAD_SETUP = [
  ForceLoadSchema,
  PressureLoadSchema,
  GravityLoadSchema,
  BearingLoadSchema,
  RemoteLoadSchema,
] as const

export type ForceLoad = typeof ForceLoadSchema.Type
export type PressureLoad = typeof PressureLoadSchema.Type
export type GravityLoad = typeof GravityLoadSchema.Type
export type BearingLoad = typeof BearingLoadSchema.Type
export type RemoteLoad = typeof RemoteLoadSchema.Type
export type LoadAdd = typeof LoadAddSchema.Type
