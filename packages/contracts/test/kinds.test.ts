import { Result } from "effect"
import { describe, expect, expectTypeOf, it } from "vitest"
import {
  AVAILABLE_LOAD_KINDS,
  AVAILABLE_SUPPORT_KINDS,
  type AvailableLoadKind,
  type AvailableSupportKind,
  BEAM_KIND,
  type LoadKind,
  CONNECTOR_KIND,
  CONNECTOR_KINDS,
  CONTACT_KIND,
  CONTACT_KINDS,
  IDEALISE_KIND,
  ITEM_KINDS,
  ItemIdSchema,
  LOAD_KIND,
  LOAD_KINDS,
  SHELL_KIND,
  SUPPORT_KIND,
  SUPPORT_KINDS,
  THERMAL_KIND,
  THERMAL_KINDS,
  type CommandName,
  commandSpec,
  decodeCommand,
} from "../src"
import type { KindEntry, KindTable } from "../src/kinds"
import { Schema } from "effect"

/*
 * Every planned kind is declared once, with a schema that takes its own examples, whether or not
 * this build can apply it (docs/specs/loads-elements-results/00-prep-kind-registries.md).
 */

const FAMILIES: ReadonlyArray<readonly [CommandName, readonly string[], KindTable<string>]> = [
  ["load.add", LOAD_KINDS, LOAD_KIND],
  ["support.add", SUPPORT_KINDS, SUPPORT_KIND],
  ["contact.set", CONTACT_KINDS, CONTACT_KIND],
  ["connector.add", CONNECTOR_KINDS, CONNECTOR_KIND],
  ["thermal.add", THERMAL_KINDS, THERMAL_KIND],
]
const SINGLES: ReadonlyArray<readonly [string, KindEntry<Schema.Top>]> = [
  ["shell.set", SHELL_KIND],
  ["beam.set", BEAM_KIND],
  ["body.idealise", IDEALISE_KIND],
]

/** A family table's entry for one of its kinds (the test lists families by their string keys). */
const entryOf = (table: KindTable<string>, kind: string): KindEntry<Schema.Top> => {
  const entry = table[kind]
  if (entry === undefined) throw new Error(`no entry for ${kind}`)
  return entry
}

describe("kind registries", () => {
  it("key each table by exactly its kind list", () => {
    for (const [cmd, kinds, table] of FAMILIES) {
      expect(Object.keys(table).toSorted(), cmd).toEqual([...kinds].toSorted())
    }
  })

  it("decode every kind's examples, available or not, as that kind", () => {
    for (const [cmd, kinds, table] of FAMILIES) {
      for (const kind of kinds) {
        for (const example of entryOf(table, kind).examples) {
          const decoded = decodeCommand(example)
          if (Result.isFailure(decoded))
            throw new Error(`${cmd} ${kind}: ${decoded.failure.message}`)
          expect(decoded.success, `${cmd} ${kind}`).toMatchObject({ cmd, kind })
        }
      }
    }
    for (const [cmd, entry] of SINGLES) {
      for (const example of entry.examples) {
        const decoded = decodeCommand(example)
        if (Result.isFailure(decoded)) throw new Error(`${cmd}: ${decoded.failure.message}`)
        expect(decoded.success.cmd).toBe(cmd)
      }
    }
  })

  it("give every kind a one-sentence when", () => {
    for (const [cmd, kinds, table] of FAMILIES) {
      for (const kind of kinds) {
        const when = entryOf(table, kind).when
        expect(when.length, `${cmd} ${kind}`).toBeGreaterThan(20)
        expect(when, `${cmd} ${kind}`).not.toContain("\n")
      }
    }
  })

  it("show catalog examples only for kinds this build can apply", () => {
    for (const [cmd, kinds, table] of FAMILIES) {
      const available = kinds.filter((k) => entryOf(table, k).available)
      const shown = commandSpec(cmd).examples.map((e) => ("kind" in e ? e.kind : undefined))
      if (available.length === 0) expect(shown, cmd).toEqual([kinds[0]])
      else for (const kind of shown) expect(available, cmd).toContain(kind)
    }
  })

  it("keep today's kinds available and the planned ones refused until built", () => {
    expect(LOAD_KINDS.filter((k) => LOAD_KIND[k].available)).toEqual([
      "force",
      "pressure",
      "gravity",
      "bearing",
      "remote",
      "temperature",
    ])
    expect(SUPPORT_KINDS.filter((k) => SUPPORT_KIND[k].available)).toEqual([
      "fixed",
      "sliding",
      "pinned",
    ])
  })

  it("refuse an unknown kind with the closest one and an example", () => {
    const decoded = decodeCommand({ cmd: "connector.add", kind: "bolts", through: "hole1" })
    if (Result.isSuccess(decoded)) throw new Error("decoded")
    expect(decoded.failure.message).toContain('did you mean "bolt"?')
    expect(decoded.failure.fix).toContain('"spring", "rigid", "bolt", "pin"')
  })

  it("take an item id of every item kind", () => {
    for (const kind of ITEM_KINDS) {
      expect(Schema.is(ItemIdSchema)(`${kind}-1`), kind).toBe(true)
    }
    expect(Schema.is(ItemIdSchema)("widget-1")).toBe(false)
  })
})

describe("tables keyed by a kind list", () => {
  it("fail to compile without an entry for every kind, and type the built kinds", () => {
    // @ts-expect-error: a table keyed by LOAD_KINDS without "torque" does not compile.
    const missing: { readonly [K in LoadKind]: string } = {
      force: "",
      pressure: "",
      gravity: "",
      bearing: "",
      remote: "",
      centrifugal: "",
      mass: "",
      temperature: "",
    }
    expectTypeOf(missing).toBeObject()
    const built: readonly AvailableLoadKind[] = [
      "force",
      "pressure",
      "gravity",
      "bearing",
      "remote",
      "temperature",
    ]
    // @ts-expect-error: a kind this build cannot apply is not an AvailableLoadKind.
    const unbuilt: AvailableLoadKind = "torque"
    expectTypeOf(unbuilt).toBeString()
    expect(AVAILABLE_LOAD_KINDS).toEqual(built)
    const fixtures: readonly AvailableSupportKind[] = ["fixed", "sliding", "pinned"]
    expect(AVAILABLE_SUPPORT_KINDS).toEqual(fixtures)
  })
})
