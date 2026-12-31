import { createHash } from "node:crypto"
import { Result, Schema, Struct } from "effect"
import { describe, expect, it } from "vitest"
import {
  AppHelloSchema,
  AuthorSchema,
  COMMAND_VALUE_SCHEMAS,
  CommandSchema,
  RPC_METHODS,
  RPC_PROTOCOL,
  RpcEventSchema,
  RpcTabsSchema,
  acceptApp,
} from "../src/index"

/*
 * RPC_PROTOCOL is what a connector and an app compare before either sends the other anything, so
 * it must change whenever a message shape changes, and only then. This keeps the fingerprint of
 * every shape on the wire for the current number: change a shape and this fails until the number
 * is bumped and the fingerprint recorded with it.
 */

/** The protocol number and the fingerprint of the shapes it stands for. */
const RECORDED = {
  protocol: 21,
  fingerprint: "1a3142ecd599afe6eb8e402891203a56b4d1e44d228812368ce0568d35f31d8b",
}

/** Words that explain a shape without changing what it accepts. */
const PROSE = new Set(["description", "title", "examples", "$comment"])
/** Keywords whose keys are names (a field called "title"), not keywords. */
const NAMED = new Set(["properties", "patternProperties", "$defs", "definitions"])

const withoutProse = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(withoutProse)
  if (typeof value !== "object" || value === null) return value
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => !PROSE.has(key))
      .map(([key, inner]) => [key, NAMED.has(key) ? namedShapes(inner) : withoutProse(inner)]),
  )
}

const namedShapes = (value: unknown): unknown =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).map(([name, inner]) => [name, withoutProse(inner)]))
    : withoutProse(value)

const shape = (schema: Schema.Top): unknown =>
  withoutProse(Schema.toJsonSchemaDocument(schema, { onExcessProperty: "error" }))

/**
 * Every shape on the wire: each method's params and result, the pushes, and what execute carries.
 * `execute` types a command's value as unknown, so each command's own value is listed here.
 */
const wire = {
  methods: Object.fromEntries(
    Struct.keys(RPC_METHODS)
      .toSorted()
      .map((method) => [
        method,
        { params: shape(RPC_METHODS[method].params), result: shape(RPC_METHODS[method].result) },
      ]),
  ),
  event: shape(RpcEventSchema),
  tabs: shape(RpcTabsSchema),
  command: shape(CommandSchema),
  values: Object.fromEntries(
    Struct.keys(COMMAND_VALUE_SCHEMAS)
      .toSorted()
      .map((cmd) => [cmd, shape(COMMAND_VALUE_SCHEMAS[cmd])]),
  ),
  author: shape(AuthorSchema),
}

const fingerprint = createHash("sha256").update(JSON.stringify(wire)).digest("hex")

describe("the RPC protocol number", () => {
  it("moves together with the shapes on the wire", () => {
    const fix = `The messages between the app and its connectors changed shape. Bump RPC_PROTOCOL in packages/contracts/src/rpc.ts to ${RECORDED.protocol + 1}, and set RECORDED in this test to { protocol: ${RECORDED.protocol + 1}, fingerprint: "${fingerprint}" }.`
    expect(RPC_PROTOCOL, "RECORDED.protocol must be RPC_PROTOCOL").toBe(RECORDED.protocol)
    expect(fingerprint, fix).toBe(RECORDED.fingerprint)
  })

  it("covers what a command answers: a sweep row's numbers are on the wire too", () => {
    expect(JSON.stringify(wire.values["study.sweep"])).toContain("unreliable")
  })

  it("keeps hello's answer frozen, so two versions can always read it", () => {
    expect(shape(AppHelloSchema)).toEqual({
      dialect: "draft-2020-12",
      schema: { $ref: "#/$defs/AppHello" },
      definitions: {
        AppHello: {
          type: "object",
          properties: {
            version: { type: "string" },
            protocol: { type: "number" },
            connector: { anyOf: [{ type: "string" }, { type: "null" }] },
          },
          required: ["version", "protocol", "connector"],
          additionalProperties: false,
        },
      },
    })
  })
})

describe("acceptApp", () => {
  const connector = { version: "0.1.4", protocol: 9 }
  const launcher = "/Applications/Loadpath.app/Contents/Resources/cli/loadpath"

  it("accepts an app of another version that speaks the same protocol", () => {
    const app = { version: "0.1.3", protocol: 9, connector: launcher }
    expect(acceptApp(app, connector)).toEqual(Result.succeed(app))
  })

  it("tells an older app to update, or the connector that came with it", () => {
    const refused = acceptApp({ version: "0.1.2", protocol: 7, connector: launcher }, connector)
    expect(Result.isFailure(refused) && refused.failure).toMatchObject({
      _tag: "AppVersionMismatch",
      message: "The Loadpath app is 0.1.2 (protocol 7) and this connector is 0.1.4 (protocol 9).",
      fix: `Update the Loadpath app (it installs a downloaded update when you quit and reopen it), or run the connector that came with the app: \`${launcher} mcp\` (\`${launcher} mcp setup <client>\` registers it); then restart this MCP server.`,
    })
  })

  it("tells a connector older than its app to use the app's", () => {
    const refused = acceptApp({ version: "0.2.0", protocol: 12, connector: launcher }, connector)
    expect(Result.isFailure(refused) && refused.failure).toMatchObject({
      message: "The Loadpath app is 0.2.0 (protocol 12) and this connector is 0.1.4 (protocol 9).",
      fix: expect.stringMatching(
        /^Use the newer connector: run the connector that came with the app/,
      ),
    })
  })
})
