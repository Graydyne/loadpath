import { Schema } from "effect"
import { type KindTable, kindLines } from "../kinds"
import { CONVECTION_KIND, ConvectionSchema } from "./thermals/convection"
import { HEAT_FLUX_KIND, HeatFluxSchema } from "./thermals/heat-flux"
import { HEAT_POWER_KIND, HeatPowerSchema } from "./thermals/heat-power"
import { RADIATION_KIND, RadiationSchema } from "./thermals/radiation"
import { TEMPERATURE_BOUNDARY_KIND, TemperatureBoundarySchema } from "./thermals/temperature"

/*
 * thermal.add: how heat enters and leaves the part (docs/specs/study-types/04). Every kind is
 * declared here with its final schema.
 */

export * from "./thermals/convection"
export * from "./thermals/heat-flux"
export * from "./thermals/heat-power"
export * from "./thermals/profile"
export * from "./thermals/radiation"
export * from "./thermals/temperature"

export const THERMAL_KINDS = [
  "temperature",
  "convection",
  "heatFlux",
  "heatPower",
  "radiation",
] as const
export type ThermalKind = (typeof THERMAL_KINDS)[number]

export const THERMAL_KIND = {
  temperature: TEMPERATURE_BOUNDARY_KIND,
  convection: CONVECTION_KIND,
  heatFlux: HEAT_FLUX_KIND,
  heatPower: HEAT_POWER_KIND,
  radiation: RADIATION_KIND,
} as const satisfies KindTable<ThermalKind>

export const THERMAL_SETUP = [
  TemperatureBoundarySchema,
  ConvectionSchema,
  HeatFluxSchema,
  HeatPowerSchema,
  RadiationSchema,
] as const

export const ThermalAddSchema = Schema.Union(THERMAL_SETUP)
export type ThermalAdd = typeof ThermalAddSchema.Type

export const isThermalKind = (k: unknown): k is ThermalKind =>
  typeof k === "string" && (THERMAL_KINDS as readonly string[]).includes(k)

export const THERMAL_KIND_LINES = kindLines(THERMAL_KINDS, THERMAL_KIND)
