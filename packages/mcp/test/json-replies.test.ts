import { type JsonSchemaObject } from "@loadpath/contracts"
import { fromJsonSchema } from "@modelcontextprotocol/server"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { PROBE_JSON, RUN_JSON, SUMMARY_JSON } from "../src/tools/results.ts"
import { SNAPSHOT_JSON } from "../src/tools/setup.ts"
import { BRACKET_SETUP, type Harness, connect, example } from "./harness.ts"

/*
 * The JSON replies agents read results from are encoded by one contracts schema each
 * (output.ts). Each tool runs here, headless and bridged to the app, and every format: "json"
 * reply is checked against that schema; a text reply carries no structuredContent, since Claude
 * Code would show the model that instead of the text.
 */

const SCHEMAS: Readonly<Record<string, JsonSchemaObject>> = {
  study_snapshot: SNAPSHOT_JSON.jsonSchema,
  study_run: RUN_JSON.jsonSchema,
  results_summary: SUMMARY_JSON.jsonSchema,
  results_probe: PROBE_JSON.jsonSchema,
}

/** The violations of `value` against the JSON schema of `tool`'s replies. */
const violations = async (tool: string, value: unknown): Promise<string[]> => {
  const validator = fromJsonSchema(SCHEMAS[tool] as Parameters<typeof fromJsonSchema>[0])
  const result = await validator["~standard"].validate(value)
  return "issues" in result && result.issues !== undefined
    ? result.issues.map((i) => `${tool}: ${i.message} at ${JSON.stringify(i.path)}`)
    : []
}

const CALLS: readonly (readonly [string, Record<string, unknown>])[] = [
  ["study_snapshot", {}],
  ["study_run", { mesh: true }],
  ["study_run", {}],
  ["results_summary", {}],
  ["results_probe", { at: "weakest" }],
  ["results_probe", { at: [0, 0, 0] }],
  ["results_probe", { at: "hole1" }],
]

describe.each([
  ["headless", false],
  ["bridged to the app", true],
])("JSON replies, %s", (_mode, app) => {
  let h: Harness
  beforeAll(async () => {
    h = await connect({ app })
    await h.call("geometry_import", { path: example("l-bracket") })
    await h.call("study_apply", { commands: BRACKET_SETUP })
  })
  afterAll(() => h.close())

  it("conform to their contracts schema, and are the same JSON as the text", async () => {
    // The check checks something: a summary without its verdict does not conform.
    expect(await violations("results_summary", { analysis: "static" })).not.toEqual([])
    for (const [tool, args] of CALLS) {
      const reply = await h.call(tool, { ...args, format: "json" })
      expect(reply.isError, `${tool} ${reply.text}`).toBe(false)
      expect(await violations(tool, reply.structured)).toEqual([])
      expect(JSON.parse(reply.text)).toEqual(reply.structured)
      // Bridged, the user's selection in the app comes with the result.
      const structured = reply.structured as Readonly<Record<string, unknown>>
      expect("selection" in structured, tool).toBe(app)
    }
  })

  it("leave the text alone, without structuredContent, by default", async () => {
    for (const [tool, args] of CALLS) {
      const reply = await h.call(tool, args)
      expect(reply.isError, `${tool} ${reply.text}`).toBe(false)
      expect(reply.structured, tool).toBeUndefined()
      expect(reply.text.startsWith("{"), tool).toBe(false)
    }
  })
})

describe("a run that outlasts the call, as JSON", () => {
  it("answers still running in the summary's schema", async () => {
    const h = await connect({ waitMs: 1 })
    try {
      await h.call("geometry_import", { path: example("l-bracket") })
      await h.call("study_apply", { commands: BRACKET_SETUP })
      const run = await h.call("study_run", { format: "json" })
      expect(run.structured).toMatchObject({
        stillRunning: expect.stringMatching(/^still running:/),
      })
      expect(await violations("study_run", run.structured)).toEqual([])
      expect(await violations("results_summary", run.structured)).toEqual([])
    } finally {
      // The run goes on after the call; stop it rather than leave a solver behind.
      await h.call("study_cancel")
      await h.close()
    }
  })
})
