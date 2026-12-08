import {
  type CommandName,
  type CommandSpec,
  type JsonSchemaObject,
  SETUP_COMMAND_NAMES,
  commandCatalog,
  commandSpec,
} from "@loadpath/contracts"
import type { ToolInputSchema } from "./tool.ts"

/*
 * Tool input schemas are generated from the contracts command catalog, never written by hand:
 * a tool that wraps one command takes that command's fields (minus "cmd") plus the tool's own
 * options. A change to a command's schema changes the tool with it.
 */

const specOf = (name: CommandName): CommandSpec => commandSpec(name)

type JsonObject = Readonly<Record<string, unknown>>

const isObject = (v: unknown): v is JsonObject =>
  typeof v === "object" && v !== null && !Array.isArray(v)

export const FORMAT_PROPERTY: JsonObject = {
  type: "string",
  enum: ["text", "json"],
  description: '"json": every field, as structuredContent too; default "text".',
}

/**
 * study_check's `expect`, in a sentence and an example instead of its generated schema (the
 * selector alone is 3.5k): the command decodes it, and commands_describe gives the full form.
 */
export const EXPECT_PROPERTY: JsonObject = {
  type: "object",
  description:
    'The user\'s facts in their words; omit what they did not say. Load kinds: force, pressure, gravity. E.g. {"loads":[{"kind":"force","value":"1 kN","direction":"+Y","on":"hole2"}],"held":[{"on":"hole1"},{"on":"hole3"}],"material":"al-6061-t6","targetSafetyFactor":2}',
}

/**
 * A section, compactly: `through` takes a selector (about 3.5k characters as a schema), which the
 * session decodes exactly, naming what is wrong. Shared by results_render, results_list, view_set.
 */
export const CLIP_PROPERTY: JsonObject = {
  type: "object",
  description:
    'A section, the side normal points to removed: {"normal": "+Z", "at": 10}, {"through": "weakest" | [x, y, z] | selector, "normal": "+Y" | [x, y, z]}, or a flat face alone {"through": "face.top"}.',
}

/**
 * Some fields of a tool's schema in fewer words: each named field loses its nested descriptions
 * and property maps (the session decodes them exactly) and takes the description given, or none
 * when null (view_set's fields that results_render already describes).
 */
export const reword = (
  schema: ToolInputSchema,
  words: Readonly<Record<string, string | null>>,
): ToolInputSchema => {
  const properties = schema["properties"]
  if (!isObject(properties)) return schema
  const bareObject = (v: JsonObject): JsonObject =>
    Object.fromEntries(
      Object.entries(v)
        .filter(([k]) => k !== "description" && k !== "properties" && k !== "additionalProperties")
        .map(([k, x]) => [k, bare(x)]),
    )
  const bare = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(bare) : isObject(v) ? bareObject(v) : v
  return {
    ...schema,
    properties: Object.fromEntries(
      Object.entries(properties).map(([k, v]) => {
        const said = words[k]
        if (said === undefined) return [k, v]
        const b = isObject(v) ? bareObject(v) : {}
        return [k, said === null ? b : { ...b, description: said }]
      }),
    ),
  }
}

/**
 * The input schema for a tool that sends one command: its fields without "cmd" (and without
 * `omit`, a command's shorthand fields the tool does not advertise), plus extras, compacted.
 */
export const commandArgsSchema = (
  name: CommandName,
  extra: Readonly<Record<string, JsonObject>> = { format: FORMAT_PROPERTY },
  omit: readonly string[] = [],
): ToolInputSchema => {
  const { properties, required, ...rest } = specOf(name).jsonSchema
  if (rest["type"] !== "object" || !isObject(properties)) {
    throw new Error(`${name} has no object schema; it cannot back a tool directly`)
  }
  const fields = Object.fromEntries(
    Object.entries(properties).filter(([k]) => k !== "cmd" && !omit.includes(k)),
  )
  const stillRequired = Array.isArray(required) ? required.filter((r) => r !== "cmd") : []
  const schema = {
    ...rest,
    properties: { ...fields, ...extra },
    ...(stillRequired.length > 0 ? { required: stillRequired } : {}),
  }
  return { ...compactSchema(schema), type: "object" }
}

/**
 * Examples for the study_apply description: three fixed ones (a material, a support, a load), so
 * a new setup command costs only its name in the enum. commands_describe has every command's.
 */
const SETUP_EXAMPLES = ["material.assign", "support.add", "load.add"] as const

export const setupExamples = (): string =>
  [
    ...SETUP_EXAMPLES.map((name) => {
      const entry = commandCatalog.find((c) => c.name === name)
      return JSON.stringify(entry?.examples[0])
    }),
    "More: commands_describe",
  ].join("\n")

export const studyApplySchema = (): ToolInputSchema => ({
  type: "object",
  properties: {
    commands: {
      type: "array",
      minItems: 1,
      description: 'Setup command objects ("cmd" and its fields), in order.',
      items: {
        type: "object",
        properties: {
          cmd: { type: "string", enum: [...SETUP_COMMAND_NAMES] },
        },
        required: ["cmd"],
      },
    },
    dry_run: {
      type: "boolean",
      description: "true: say what they would do and what study_check would say; nothing changes.",
    },
    propose: {
      type: "boolean",
      description:
        "true: show them on the model and wait for the user to accept or reject (with a reason); nothing changes unless accepted. Use for a setup from the user's request.",
    },
    format: FORMAT_PROPERTY,
  },
  required: ["commands"],
  additionalProperties: false,
})

export const objectSchema = (
  properties: Readonly<Record<string, JsonObject>>,
  required: readonly string[] = [],
): ToolInputSchema => ({
  type: "object",
  properties,
  ...(required.length > 0 ? { required: [...required] } : {}),
  additionalProperties: false,
})

/**
 * Hoist subschemas that repeat (the target selector appears once per load kind) into $defs, so
 * a command's schema reads once per shape instead of five times. Equivalent JSON Schema.
 */
export const hoistRepeats = (schema: JsonSchemaObject, minChars = 200): JsonSchemaObject => {
  // Only schemas are hoisted: a "properties" value is a map of names, not a schema.
  const seen = new Map<string, { count: number; key: string }>()
  const count = (node: unknown, key: string, isSchema: boolean): void => {
    if (Array.isArray(node)) {
      for (const child of node) count(child, key, isSchema)
      return
    }
    if (!isObject(node)) return
    const text = JSON.stringify(node)
    if (isSchema && text.length >= minChars) {
      const entry = seen.get(text)
      seen.set(text, { count: (entry?.count ?? 0) + 1, key: entry?.key ?? key })
    }
    for (const [k, v] of Object.entries(node)) {
      if (k === "properties" && isObject(v)) {
        for (const [name, child] of Object.entries(v)) count(child, name, true)
      } else {
        count(
          v,
          key,
          k === "anyOf" || k === "items" || k === "prefixItems" || k === "oneOf" || k === "allOf",
        )
      }
    }
  }
  count(schema, "root", true)
  const defs: Record<string, JsonObject> = {}
  const names = new Map<string, string>()
  const rebuild = (node: unknown, isSchema: boolean): unknown => {
    if (Array.isArray(node)) return node.map((child) => rebuild(child, isSchema))
    if (!isObject(node)) return node
    const text = JSON.stringify(node)
    const entry = isSchema ? seen.get(text) : undefined
    if (entry === undefined || entry.count < 2) return rebuildEntries(node)
    let name = names.get(text)
    if (name === undefined) {
      name = [...names.values()].includes(entry.key) ? `${entry.key}${names.size + 1}` : entry.key
      names.set(text, name)
      defs[name] = rebuildEntries(node)
    }
    return { $ref: `#/$defs/${name}` }
  }
  /** The object with its entries rebuilt: itself never replaced by a reference. */
  const rebuildEntries = (node: JsonObject): JsonObject =>
    Object.fromEntries(
      Object.entries(node).map(([k, v]) => {
        if (k === "properties" && isObject(v)) {
          return [
            k,
            Object.fromEntries(
              Object.entries(v).map(([name, child]) => [name, rebuild(child, true)]),
            ),
          ]
        }
        return [
          k,
          rebuild(
            v,
            k === "anyOf" || k === "items" || k === "prefixItems" || k === "oneOf" || k === "allOf",
          ),
        ]
      }),
    )
  const body = rebuildEntries(schema)
  return Object.keys(defs).length > 0 ? { ...body, $defs: defs } : body
}

const SCHEMA_LISTS = new Set(["anyOf", "oneOf", "allOf", "prefixItems"])

/**
 * The same JSON Schema in fewer tokens, for tool definitions an agent reads on every turn. It
 * accepts and rejects exactly what the input accepts and rejects, and uses no `$ref` (some MCP
 * clients do not resolve references in tool schemas):
 * - a nested description or examples list already given earlier in the document is said once
 *   (a property keeps its own, so every field the agent fills is described);
 * - `prefixItems` that repeat one type (Effect's non-empty arrays and vectors) become `items`;
 * - integer bounds at ±Number.MAX_SAFE_INTEGER, which every JSON integer meets, are dropped.
 */
export const compactSchema = (schema: JsonSchemaObject): JsonSchemaObject => {
  const said = new Set<string>()
  const walk = (node: unknown, isSchema: boolean, isProperty = false): unknown => {
    if (Array.isArray(node)) return node.map((child) => walk(child, isSchema))
    return isObject(node) ? walkObject(node, isSchema, isProperty) : node
  }
  // isProperty: the schema of a named field (a value of a "properties" map).
  const walkObject = (node: JsonObject, isSchema: boolean, isProperty: boolean): JsonObject => {
    if (!isSchema) {
      return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, walk(v, true, true)]))
    }
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(uniformTuple(node))) {
      if (k === "description" || k === "examples") {
        const text = JSON.stringify(v)
        if (said.has(text) && !isProperty) continue
        said.add(text)
        out[k] = v
      } else if (k === "maximum" && v === Number.MAX_SAFE_INTEGER) {
        continue
      } else if (k === "minimum" && v === Number.MIN_SAFE_INTEGER) {
        continue
      } else if (k === "properties") {
        out[k] = walk(v, false)
      } else if (k === "enum" || k === "required" || k === "const" || k === "default") {
        out[k] = v
      } else {
        out[k] = walk(v, isObject(v) || SCHEMA_LISTS.has(k))
      }
    }
    return out
  }
  return walkObject(schema, true, false)
}

/** `prefixItems: [T, T]` (with `items: T`, or no more items allowed) says `items: T`. */
const uniformTuple = (node: JsonObject): JsonObject => {
  const prefix = node["prefixItems"]
  if (!Array.isArray(prefix) || prefix.length === 0) return node
  const first = JSON.stringify(prefix[0])
  if (!prefix.every((p) => JSON.stringify(p) === first)) return node
  const items = node["items"]
  const closed = items === undefined && node["maxItems"] === prefix.length
  if (!closed && (items === undefined || JSON.stringify(items) !== first)) return node
  const { prefixItems: _prefix, ...rest } = node
  return { ...rest, items: prefix[0] ?? {} }
}
