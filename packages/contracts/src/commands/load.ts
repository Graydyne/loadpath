import { Schema } from "effect"
import { type AvailableKind, type KindTable, availableKinds, kindLines } from "../kinds"
import { BEARING_KIND, BearingLoadSchema } from "./loads/bearing"
import { CENTRIFUGAL_KIND, CentrifugalLoadSchema } from "./loads/centrifugal"
import { FORCE_KIND, ForceLoadSchema } from "./loads/force"
import { GRAVITY_KIND, GravityLoadSchema } from "./loads/gravity"
import { MASS_KIND, MassLoadSchema } from "./loads/mass"
import { PRESSURE_KIND, PressureLoadSchema } from "./loads/pressure"
import { REMOTE_KIND, RemoteLoadSchema } from "./loads/remote"
import { TEMPERATURE_KIND, TemperatureLoadSchema } from "./loads/temperature"
import { TORQUE_KIND, TorqueLoadSchema } from "./loads/torque"

/*
 * load.add: every planned load kind, declared once. Each kind's schema, availability and examples
 * live in loads/<kind>.ts; the lane that builds a kind flips its `available` there.
 */

export * from "./loads/bearing"
export * from "./loads/centrifugal"
export * from "./loads/force"
export * from "./loads/gravity"
export * from "./loads/mass"
export * from "./loads/pressure"
export * from "./loads/remote"
export * from "./loads/temperature"
export * from "./loads/torque"

export const LOAD_KINDS = [
  "force",
  "pressure",
  "gravity",
  "bearing",
  "remote",
  "torque", // loads-elements-results/02
  "centrifugal", // loads-elements-results/03
  "mass", // loads-elements-results/05 (study-types modal reads it)
  "temperature", // study-types/06
] as const
export type LoadKind = (typeof LOAD_KINDS)[number]

/** Each kind's schema, availability and examples. */
export const LOAD_KIND = {
  force: FORCE_KIND,
  pressure: PRESSURE_KIND,
  gravity: GRAVITY_KIND,
  bearing: BEARING_KIND,
  remote: REMOTE_KIND,
  torque: TORQUE_KIND,
  centrifugal: CENTRIFUGAL_KIND,
  mass: MASS_KIND,
  temperature: TEMPERATURE_KIND,
} as const satisfies KindTable<LoadKind>

/** Loads that act on faces; the others act on the whole part. */
export const TargetedLoadSchema = Schema.Union([
  ForceLoadSchema,
  PressureLoadSchema,
  BearingLoadSchema,
  RemoteLoadSchema,
  TorqueLoadSchema,
  MassLoadSchema,
])
/** Loads on the whole part: no target. */
export const BodyLoadSchema = Schema.Union([
  GravityLoadSchema,
  CentrifugalLoadSchema,
  TemperatureLoadSchema,
])

/** This family's setup commands, in the order the command unions list them. */
export const LOAD_SETUP = [
  ForceLoadSchema,
  PressureLoadSchema,
  GravityLoadSchema,
  BearingLoadSchema,
  RemoteLoadSchema,
  TorqueLoadSchema,
  CentrifugalLoadSchema,
  MassLoadSchema,
  TemperatureLoadSchema,
] as const

export const LoadAddSchema = Schema.Union(LOAD_SETUP)

export type LoadAdd = typeof LoadAddSchema.Type
export type LoadOf<K extends LoadKind> = Extract<LoadAdd, { readonly kind: K }>
export type TargetedLoad = typeof TargetedLoadSchema.Type
export type BodyLoad = typeof BodyLoadSchema.Type

export const isLoadKind = (k: unknown): k is LoadKind =>
  typeof k === "string" && (LOAD_KINDS as readonly string[]).includes(k)

/** What commands_describe says about each load kind. */
export const LOAD_KIND_LINES = kindLines(LOAD_KINDS, LOAD_KIND)

/** The load kinds this build applies: what menus and panels offer. */
export type AvailableLoadKind = AvailableKind<typeof LOAD_KIND>
export const AVAILABLE_LOAD_KINDS = availableKinds(
  LOAD_KINDS,
  LOAD_KIND,
) as readonly AvailableLoadKind[]
