import { Schema } from "effect"
import { type KindTable, kindLines } from "../kinds"
import { BOLT_KIND, ConnectorBoltSchema } from "./connectors/bolt"
import { ConnectorPinSchema, PIN_KIND } from "./connectors/pin"
import { ConnectorRigidSchema, RIGID_KIND } from "./connectors/rigid"
import { ConnectorSpringSchema, SPRING_KIND } from "./connectors/spring"

/*
 * connector.add: springs, rigid links, bolts and pins (docs/specs/assemblies/00-foundation.md).
 * Every kind is declared here with its final schema; specs 07 to 10 build them.
 */

export * from "./connectors/bolt"
export * from "./connectors/pin"
export * from "./connectors/rigid"
export * from "./connectors/spring"

export const CONNECTOR_KINDS = ["spring", "rigid", "bolt", "pin"] as const
export type ConnectorKind = (typeof CONNECTOR_KINDS)[number]

export const CONNECTOR_KIND = {
  spring: SPRING_KIND,
  rigid: RIGID_KIND,
  bolt: BOLT_KIND,
  pin: PIN_KIND,
} as const satisfies KindTable<ConnectorKind>

export const CONNECTOR_SETUP = [
  ConnectorSpringSchema,
  ConnectorRigidSchema,
  ConnectorBoltSchema,
  ConnectorPinSchema,
] as const

export const ConnectorAddSchema = Schema.Union(CONNECTOR_SETUP)
export type ConnectorAdd = typeof ConnectorAddSchema.Type
export type ConnectorOf<K extends ConnectorKind> = Extract<ConnectorAdd, { readonly kind: K }>

export const isConnectorKind = (k: unknown): k is ConnectorKind =>
  typeof k === "string" && (CONNECTOR_KINDS as readonly string[]).includes(k)

export const CONNECTOR_KIND_LINES = kindLines(CONNECTOR_KINDS, CONNECTOR_KIND)
