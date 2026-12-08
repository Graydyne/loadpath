import type { Schema } from "effect"
import { type LoadpathErrorOf, loadpathError } from "./errors"
import { quoteList } from "./text"

/*
 * Every planned kind of every setup family (loads, fixtures, connections, connectors, thermal
 * boundaries, shells, beams) is declared once, ahead of its build, with its final schema
 * (docs/specs/loads-elements-results/00-prep-kind-registries.md). A kind this build cannot apply
 * yet still decodes, so its error is precise, and the session refuses it with KindNotAvailable.
 * Each kind lives in its own file (`commands/<family>/<kind>.ts`), so the lane that builds it
 * edits that file and never a shared list.
 */

/** Whether this build can apply and solve a kind, and when to use it. */
export interface KindAvailability {
  readonly available: boolean
  /** The kind in plain words, as a sentence names it: "a torque", "a fixed support". */
  readonly noun: string
  /** One sentence: when to use this kind. commands_describe prints it beside the schema. */
  readonly when: string
}

/** One kind of a command family: its schema, its availability, and examples of it. */
export interface KindEntry<S extends Schema.Top> extends KindAvailability {
  readonly schema: S
  /**
   * Commands of this kind as an agent sends them. The catalog shows them while the kind is
   * available; tests decode them either way, so a declared schema is proven to take its input.
   */
  readonly examples: readonly [S["Encoded"], ...S["Encoded"][]]
}

/**
 * A kind's entry, checked against its own schema's input shape. `available` keeps its literal
 * type, so the kinds this build applies are a type (AvailableKind) that UI tables are keyed by:
 * flipping a kind to available fails to compile until it has its panel.
 */
export const kindEntry = <S extends Schema.Top, const A extends boolean>(
  entry: KindEntry<S> & { readonly available: A },
): KindEntry<S> & { readonly available: A } => entry

/** The kinds of a table whose entry says `available: true`. */
export type AvailableKind<T extends { readonly [k: string]: KindAvailability }> = {
  [K in keyof T]: T[K]["available"] extends true ? K : never
}[keyof T] &
  string

/** A table of one family's kinds, keyed by the family's kind list. */
export type KindTable<K extends string> = { readonly [P in K]: KindEntry<Schema.Top> }

/** The kinds of a table this build can apply, in list order. */
export const availableKinds = <K extends string, T extends KindTable<K>>(
  kinds: readonly K[],
  table: T,
): readonly (K & AvailableKind<T>)[] =>
  kinds.filter((k): k is K & AvailableKind<T> => table[k].available)

/** What commands_describe says per kind: its name, whether it is in this build, and when to use it. */
export interface KindLine {
  readonly kind: string
  readonly available: boolean
  readonly when: string
}

export const kindLines = <K extends string>(
  kinds: readonly K[],
  table: KindTable<K>,
): readonly KindLine[] =>
  kinds.map((kind) => ({ kind, available: table[kind].available, when: table[kind].when }))

/**
 * The refusal of a kind this build declares but cannot apply yet, in plain words, with the kinds
 * of the same command it can apply. Retried "never": only a newer build applies it.
 */
export const kindNotAvailable = <K extends string>(
  cmd: string,
  kind: K,
  kinds: readonly K[],
  table: KindTable<K>,
): LoadpathErrorOf<"KindNotAvailable"> => {
  const usable = availableKinds(kinds, table)
  return loadpathError(
    "KindNotAvailable",
    `This build cannot apply ${table[kind].noun} yet.`,
    usable.length === 0
      ? `Leave out ${cmd} for now; a later Loadpath build adds it.`
      : `Use a ${cmd} kind this build applies (${quoteList(usable)}), or update Loadpath.`,
    { cmd, kind },
  )
}

/** True when this build can apply `kind`. */
export const isAvailable = <K extends string, T extends KindTable<K>>(
  kind: K,
  table: T,
): kind is K & AvailableKind<T> => table[kind].available
