import { Schema } from "effect"
import { type AvailableKind, type KindTable, availableKinds, kindLines } from "../kinds"
import { COMPONENTS_KIND, ComponentsSupportSchema } from "./supports/components"
import { ELASTIC_KIND, ElasticSupportSchema } from "./supports/elastic"
import { FIXED_KIND, FixedSupportSchema } from "./supports/fixed"
import { PINNED_KIND, PinnedSupportSchema } from "./supports/pinned"
import { REMOTE_SUPPORT_KIND, RemoteSupportSchema } from "./supports/remote"
import { SLIDING_KIND, SlidingSupportSchema } from "./supports/sliding"
import { SYMMETRY_KIND, SymmetrySupportSchema } from "./supports/symmetry"

/*
 * support.add: every planned fixture kind, declared once. Each kind's schema, availability and
 * examples live in supports/<kind>.ts. The first three keep the JSON they always took.
 */

export * from "./supports/components"
export * from "./supports/elastic"
export * from "./supports/fixed"
export * from "./supports/pinned"
export * from "./supports/remote"
export * from "./supports/sliding"
export * from "./supports/symmetry"

export const SUPPORT_KINDS = [
  "fixed",
  "sliding",
  "pinned",
  "components", // loads-elements-results/06 and 07
  "symmetry", // loads-elements-results/08
  "elastic", // loads-elements-results/09
  "remote", // loads-elements-results/04
] as const
export type SupportKind = (typeof SUPPORT_KINDS)[number]

export const SUPPORT_KIND = {
  fixed: FIXED_KIND,
  sliding: SLIDING_KIND,
  pinned: PINNED_KIND,
  components: COMPONENTS_KIND,
  symmetry: SYMMETRY_KIND,
  elastic: ELASTIC_KIND,
  remote: REMOTE_SUPPORT_KIND,
} as const satisfies KindTable<SupportKind>

/** The fixture kinds this build applies: what menus and panels offer. */
export type AvailableSupportKind = AvailableKind<typeof SUPPORT_KIND>
export const AVAILABLE_SUPPORT_KINDS = availableKinds(
  SUPPORT_KINDS,
  SUPPORT_KIND,
) as readonly AvailableSupportKind[]

/** This family's setup commands, in the order the command unions list them. */
export const SUPPORT_SETUP = [
  FixedSupportSchema,
  SlidingSupportSchema,
  PinnedSupportSchema,
  ComponentsSupportSchema,
  SymmetrySupportSchema,
  ElasticSupportSchema,
  RemoteSupportSchema,
] as const

export const SupportAddSchema = Schema.Union(SUPPORT_SETUP)

export type SupportAdd = typeof SupportAddSchema.Type
export type SupportOf<K extends SupportKind> = Extract<SupportAdd, { readonly kind: K }>

export const isSupportKind = (k: unknown): k is SupportKind =>
  typeof k === "string" && (SUPPORT_KINDS as readonly string[]).includes(k)

/** What commands_describe says about each fixture kind. */
export const SUPPORT_KIND_LINES = kindLines(SUPPORT_KINDS, SUPPORT_KIND)
