import { type JsonSchemaObject, RunSnapshotSchema, SelectionViewSchema } from "@loadpath/contracts"
import { Schema } from "effect"
import { compactSchema, hoistRepeats } from "./schemas.ts"
import { type Format, type ToolReply, text } from "./tool.ts"

/*
 * The JSON form of a tool's result, from one Effect schema in the contracts: a `format: "json"`
 * reply is that schema's encoding, so it cannot drift from the contracts. No tool declares the
 * schema as an MCP outputSchema: that would oblige structuredContent on every reply, and Claude
 * Code shows the model structuredContent instead of the readable text (agent-interface.test.ts).
 */

export interface JsonReply<A> {
  /** The JSON Schema every `format: "json"` reply conforms to (tests check the replies). */
  readonly jsonSchema: JsonSchemaObject
  /**
   * `value` as the agent asked for it: `toText(value)` alone for "text"; for "json", its
   * encoding as JSON text and as structuredContent.
   */
  readonly reply: <B extends A>(value: B, format: Format, toText: (value: B) => string) => ToolReply
}

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v)

type Json = Parameters<typeof compactSchema>[0]

/** Self-contained JSON Schema, compacted, with repeated shapes hoisted into $defs once. */
const jsonSchemaOf = (schema: Schema.Top): JsonSchemaObject => {
  const document = Schema.toJsonSchemaDocument(schema, { referencePolicy: () => undefined })
  const hoisted = hoistRepeats(compactSchema(document.schema as Json))
  if (!isRecord(hoisted)) throw new Error("A JSON reply schema must be a JSON object schema.")
  return hoisted
}

/**
 * Bridged, a JSON reply also carries the user's selection in the app (selection.ts), so the
 * schema declares it. A union of objects gets `type: "object"` beside its anyOf.
 */
const withSelectionProperty = (schema: JsonSchemaObject): JsonSchemaObject => {
  const properties = isRecord(schema["properties"]) ? schema["properties"] : {}
  return {
    ...schema,
    type: "object",
    properties: { ...properties, selection: jsonSchemaOf(SelectionViewSchema) },
  }
}

export const jsonReply = <S extends Schema.Codec<unknown, unknown>>(
  schema: S,
): JsonReply<S["Type"]> => {
  const encode = Schema.encodeSync(schema)
  return {
    jsonSchema: withSelectionProperty(jsonSchemaOf(schema)),
    reply: (value, format, toText) => {
      if (format === "text") return text(toText(value))
      const structuredContent = encode(value)
      if (!isRecord(structuredContent)) {
        throw new Error("A JSON reply must encode to a JSON object.")
      }
      return {
        content: [{ type: "text", text: JSON.stringify(structuredContent) }],
        structuredContent,
        textIsJson: true,
      }
    },
  }
}

/** A long call that stopped waiting while its job goes on: the sentence its text says, and the job. */
export const StillRunningSchema = Schema.Struct({
  /** Starts with "still running:" and says what to call next. */
  stillRunning: Schema.String,
  run: RunSnapshotSchema,
}).annotate({ identifier: "StillRunning" })
export type StillRunning = typeof StillRunningSchema.Type
