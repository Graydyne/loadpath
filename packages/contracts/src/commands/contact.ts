import { Schema } from "effect"
import { type KindTable, kindLines } from "../kinds"
import { BONDED_KIND, ContactBondedSchema } from "./contacts/bonded"
import { CONTACT_PAIR_KIND, ContactContactSchema } from "./contacts/contact"
import { ContactFreeSchema, FREE_KIND } from "./contacts/free"
import { ContactShrinkFitSchema, SHRINK_FIT_KIND } from "./contacts/shrink-fit"

/*
 * contact.set: how two bodies or faces meet (docs/specs/assemblies/00-foundation.md). Every kind
 * is declared here with its final schema; specs 02 to 06 build them.
 */

export * from "./contacts/bonded"
export * from "./contacts/contact"
export * from "./contacts/free"
export * from "./contacts/shrink-fit"

export const CONTACT_KINDS = ["bonded", "free", "contact", "shrinkFit"] as const
export type ContactKind = (typeof CONTACT_KINDS)[number]

export const CONTACT_KIND = {
  bonded: BONDED_KIND,
  free: FREE_KIND,
  contact: CONTACT_PAIR_KIND,
  shrinkFit: SHRINK_FIT_KIND,
} as const satisfies KindTable<ContactKind>

export const CONTACT_SETUP = [
  ContactBondedSchema,
  ContactFreeSchema,
  ContactContactSchema,
  ContactShrinkFitSchema,
] as const

export const ContactSetSchema = Schema.Union(CONTACT_SETUP)
export type ContactSet = typeof ContactSetSchema.Type

export const isContactKind = (k: unknown): k is ContactKind =>
  typeof k === "string" && (CONTACT_KINDS as readonly string[]).includes(k)

export const CONTACT_KIND_LINES = kindLines(CONTACT_KINDS, CONTACT_KIND)
