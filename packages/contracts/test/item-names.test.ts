import { Result } from "effect"
import { describe, expect, it } from "vitest"
import {
  ItemIdSchema,
  commandCatalog,
  decodeCommand,
  parseCommand,
  resolveItemNames,
} from "../src/index"

const ID = /^(support|load|thermal|contact|connector|refine|shell|beam)-[1-9][0-9]*$/

/** Every string in `value` that looks like an item id, swapped for a name. */
const named = (value: unknown): unknown => {
  if (typeof value === "string") return ID.test(value) ? `Name of ${value}` : value
  if (Array.isArray(value)) return value.map(named)
  if (typeof value === "object" && value !== null)
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, named(v)]))
  return value
}

/** Item ids in `value`, as the names `named` gives them. */
const idsIn = (value: unknown): string[] =>
  JSON.stringify(value)
    .match(/"((support|load|thermal|contact|connector|refine|shell|beam)-[0-9]+)"/g)
    ?.map((s) => s.slice(1, -1)) ?? []

/**
 * Fields that take an item id or something else: there a name means a named set, so an item's
 * name is not looked up. Every other item id field takes a name.
 */
const ID_OR_SELECTOR = new Set(["view.focus", "selection.set", "markup.add", "markup.update"])

describe("an item's name goes wherever only an item id goes", () => {
  it("resolves names in every catalog example back to the same command", () => {
    const covered: string[] = []
    for (const spec of commandCatalog) {
      for (const example of spec.examples) {
        const ids = idsIn(example)
        if (ids.length === 0 || ID_OR_SELECTOR.has(spec.name)) continue
        const items = [...new Set(ids)].map((id) => ({
          id: ItemIdSchema.make(id),
          name: `Name of ${id}`,
        }))
        const resolved = resolveItemNames(named(example), items)
        expect(Result.isSuccess(resolved), `${spec.name} ${JSON.stringify(example)}`).toBe(true)
        if (Result.isSuccess(resolved))
          expect(decodeCommand(resolved.success)).toEqual(decodeCommand(example))
        // Outside the session the name passes the check and is sent as it is.
        const parsed = parseCommand(named(example))
        expect(Result.isSuccess(parsed), spec.name).toBe(true)
        if (Result.isSuccess(parsed)) expect(JSON.stringify(parsed.success)).toContain("Name of ")
        covered.push(spec.name)
      }
    }
    expect(new Set(covered)).toEqual(
      new Set([
        "item.update",
        "item.remove",
        "item.suppress",
        "study.sweep",
        "study.apply",
        "selection.confirm",
      ]),
    )
  })
})
