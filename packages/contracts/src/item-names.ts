import { Result, Schema, SchemaAST } from "effect"
import { commandSchema, commandShapeError, decodeCommand } from "./catalog"
import { type CommandJson, encodeCommand } from "./commands"
import { type LoadpathError, loadpathError } from "./errors"
import { type ItemId, ItemIdSchema } from "./geometry"
import { isRecord } from "./schema-util"
import { closestMatches, quoteInput } from "./text"

/*
 * An item's name goes wherever its id goes: {"id": "Payload"} as well as {"id": "load-1"}. The
 * fields are found from the command schemas (every field that takes only an item id), so a new
 * command with an item id takes names too. A field that takes an id or a selector (view.focus,
 * a note's place) is not one: there a name is a named set's.
 */

/** An item as a person names it: its own name, else the tree's label ("Force-2"). */
export interface ItemName {
  readonly id: ItemId
  readonly name: string
}

const ID_CHECKS = ItemIdSchema.ast.checks ?? []
const isItemIdField = (ast: SchemaAST.AST): boolean =>
  ID_CHECKS.length > 0 && ID_CHECKS.every((c) => ast.checks?.includes(c) === true)

const isItemId: (value: unknown) => boolean = Schema.is(ItemIdSchema)

/**
 * A union member fits `value` when it declares every key `value` has and each literal field it
 * declares (its "cmd", "kind") matches.
 */
const fits = (member: SchemaAST.AST, value: Readonly<Record<string, unknown>>): boolean => {
  if (SchemaAST.isUnion(member)) return member.types.some((t) => fits(t, value))
  if (!SchemaAST.isObjects(member)) return false
  const keys = new Set(member.propertySignatures.map((p) => String(p.name)))
  return (
    Object.keys(value).every((k) => keys.has(k)) &&
    member.propertySignatures.every(
      (p) =>
        !SchemaAST.isLiteral(p.type) ||
        !(String(p.name) in value) ||
        value[String(p.name)] === p.type.literal,
    )
  )
}

/** `value` with `f` applied to every string in a field that takes only an item id. */
const mapRefs = (ast: SchemaAST.AST, value: unknown, f: (ref: string) => string): unknown => {
  if (isItemIdField(ast)) return typeof value === "string" ? f(value) : value
  if (SchemaAST.isObjects(ast) && isRecord(value)) {
    let out: Record<string, unknown> | null = null
    for (const p of ast.propertySignatures) {
      const key = String(p.name)
      if (!(key in value)) continue
      const next = mapRefs(p.type, value[key], f)
      if (next !== value[key]) out = { ...(out ?? value), [key]: next }
    }
    return out ?? value
  }
  if (SchemaAST.isUnion(ast) && isRecord(value)) {
    const member = ast.types.find((t) => fits(t, value))
    return member === undefined ? value : mapRefs(member, value, f)
  }
  if (SchemaAST.isArrays(ast) && Array.isArray(value)) {
    const rest = ast.rest[0]
    let changed = false
    const next = value.map((v: unknown, i) => {
      const element = ast.elements[i] ?? rest
      const mapped = element === undefined ? v : mapRefs(element, v, f)
      if (mapped !== v) changed = true
      return mapped
    })
    return changed ? next : value
  }
  return value
}

/** `input` with `f` on every item reference, if it is a command at all. */
const mapCommandRefs = (input: unknown, f: (ref: string) => string): unknown => {
  // A command too deep or too long to read goes to decodeCommand unchanged, which refuses it.
  if (!isRecord(input) || commandShapeError(input) !== null) return input
  const cmd = input["cmd"]
  const schema = typeof cmd === "string" ? commandSchema(cmd) : null
  return schema === null ? input : mapRefs(schema.ast, input, f)
}

const normal = (name: string): string => name.trim().toLowerCase()

const listed = (items: readonly ItemName[]): string =>
  items.map((i) => `${i.name} (${i.id})`).join(", ")

const unknownName = (name: string, items: readonly ItemName[]): LoadpathError => {
  const suggestions = closestMatches(
    name,
    items.map((i) => i.name),
  )
  return loadpathError(
    "ItemNotFound",
    `No item is named ${quoteInput(name)}${items.length === 0 ? "; the study has no supports, loads or refinements yet" : `; the items are ${listed(items)}`}.`,
    suggestions[0] !== undefined
      ? `Did you mean "${suggestions[0]}"?`
      : "Give an item's id or its name as the study tree shows it.",
    { suggestions },
  )
}

const sharedName = (name: string, items: readonly ItemName[]): LoadpathError =>
  loadpathError(
    "ItemNotFound",
    `${items.length} items are named "${name}": ${listed(items)}.`,
    `Give the id of the one you mean, e.g. "${items[0]?.id ?? "load-1"}".`,
    { suggestions: items.map((i) => i.id) },
  )

/**
 * `input` with every item named by its name (any case) given by its id instead, ready to decode.
 * An id stays as it is. A name no item has, or that two items share, is refused naming them.
 */
export const resolveItemNames = (
  input: unknown,
  items: readonly ItemName[],
): Result.Result<unknown, LoadpathError> => {
  let failure: LoadpathError | null = null
  const resolved = mapCommandRefs(input, (ref) => {
    if (failure !== null || isItemId(ref)) return ref
    const matches = items.filter((i) => normal(i.name) === normal(ref))
    const [only] = matches
    if (matches.length === 1 && only !== undefined) return only.id
    failure = matches.length === 0 ? unknownName(ref, items) : sharedName(ref, matches)
    return ref
  })
  return failure === null ? Result.succeed(resolved) : Result.fail(failure)
}

/** Any valid id: a name stands in for one while a command is checked outside the session. */
const STAND_IN = "load-1"

/**
 * Decode a command from outside the session, where item names cannot be resolved yet: a name is
 * checked as if it were an id, and the encoded command keeps the name for the session to resolve.
 */
export const parseWithItemNames = (input: unknown): Result.Result<CommandJson, LoadpathError> => {
  const refs: string[] = []
  const checked = mapCommandRefs(input, (ref) => {
    refs.push(ref)
    return isItemId(ref) ? ref : STAND_IN
  })
  return Result.map(decodeCommand(checked), (command) => {
    let i = 0
    // The walk swaps strings in item id fields only: the value is still the encoded command.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    return mapCommandRefs(encodeCommand(command), (ref) => refs[i++] ?? ref) as CommandJson
  })
}
