import { mkdtempSync } from "node:fs"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { TOOLS, toolsFor } from "../src/index.ts"
import { BRACKET_SETUP, type Harness, connect, example } from "./harness.ts"

/*
 * What the tool surface costs and gives an agent, held to the rules in
 * docs/exemplars/agent-tool-design.md: definitions within a token budget and free of repeated
 * text, structured content only where the agent asked for JSON (Claude Code shows the model
 * structuredContent instead of the text, so the readable verdict-first text must stay alone),
 * errors in the same JSON shape as `loadpath --json`, files as resource links, and no progress
 * for a request the client cancelled.
 */

let h: Harness
beforeAll(async () => {
  h = await connect()
})
afterAll(() => h.close())

/** What one tool costs in the agent's prompt: name, description and input schema. */
const definitionChars = (t: {
  name: string
  description?: string | undefined
  inputSchema: unknown
}) =>
  JSON.stringify({ name: t.name, description: t.description, input_schema: t.inputSchema }).length

interface Sub {
  readonly schema: Record<string, unknown>
  /** The schema of a named field: it keeps its own description even when a sibling's matches. */
  readonly isProperty: boolean
}

/** Every subschema of a JSON Schema, in document order (property maps are not schemas). */
const subschemas = (node: unknown, isProperty = false): Sub[] => {
  if (Array.isArray(node)) return node.flatMap((n) => subschemas(n))
  if (typeof node !== "object" || node === null) return []
  const out: Sub[] = [{ schema: node as Record<string, unknown>, isProperty }]
  for (const [k, v] of Object.entries(node)) {
    if (k === "properties" && typeof v === "object" && v !== null) {
      for (const x of Object.values(v).flatMap((p) => subschemas(p, true))) out.push(x)
    } else if (k !== "examples" && k !== "enum" && k !== "required") {
      for (const x of subschemas(v)) out.push(x)
    }
  }
  return out
}

/** Every tool: bridged to the app, a session lists them all; headless, fewer. */
const allTools = async () => {
  const app = await connect({ app: true })
  const { tools } = await app.client.listTools()
  await app.close()
  expect(tools.length).toBe(TOOLS.length)
  return tools
}

describe("tool definitions", () => {
  // About 4 characters per token: 2,500 characters is roughly 600 tokens per tool.
  const PER_TOOL = 2_500
  const ALLOWANCE: Readonly<Record<string, number>> = {
    // The full face-selector schema (names, ids, queries, CadQuery strings) is about 3.5k.
    geometry_query: 5_000,
    results_probe: 5_200,
    // Three fixed examples and the setup enum; kinds and every other example are in
    // commands_describe. 3,472 → 1,973 with the kind registries (2026-12-07), so a new setup
    // command costs only its name. Held at 3,300 to keep that room for the specs that follow.
    study_apply: 3_300,
  }
  // Was 30,974 before docs/exemplars/agent-tool-design.md; raise it only with a reason.
  // 25,000 → 29,000: view_focus, view_set and selection_set (3.7k together, with a compact
  // target instead of the 3.5k selector schema each) let agents show the user what they mean.
  // 29,000 → 30,000: geometry_heal (0.9k), the opt-in repair the import report points to.
  // markups (0.3k) fits under it: its arguments are the command, which the session decodes.
  // 29,625 → 28,070 with the kind registries (study_apply 3,472 → 1,973; results_render 2,452 →
  // 2,396, its field a described string, not an enum); the cap stays.
  const TOTAL = 30_000

  it("stay within the token budget, per tool and in total", async () => {
    const tools = await allTools()
    const over = tools
      .map((t) => ({ name: t.name, chars: definitionChars(t) }))
      .filter((t) => t.chars > (ALLOWANCE[t.name] ?? PER_TOOL))
    expect(over).toEqual([])
    expect(tools.reduce((n, t) => n + definitionChars(t), 0)).toBeLessThanOrEqual(TOTAL)
  })

  it("keep study_apply at most 3,300 characters, so new setup commands still fit", async () => {
    const apply = (await allTools()).find((t) => t.name === "study_apply")
    expect(apply).toBeDefined()
    if (apply !== undefined) expect(definitionChars(apply)).toBeLessThanOrEqual(3_300)
  })

  it("list every kind of a family command, and say which this build applies", async () => {
    const reply = await h.client.callTool({
      name: "commands_describe",
      arguments: { name: "load.add" },
    })
    const text = JSON.stringify(reply.content)
    expect(text).toContain("force: ")
    expect(text).toContain("torque: ")
    expect(text).toContain("(not in this build yet)")
  })

  it("say each nested description and example once per tool", async () => {
    const tools = await allTools()
    for (const tool of tools) {
      const seen = new Set<string>()
      for (const { schema, isProperty } of subschemas(tool.inputSchema)) {
        for (const key of ["description", "examples"] as const) {
          if (schema[key] === undefined) continue
          const text = JSON.stringify(schema[key])
          if (!isProperty) {
            expect(seen.has(text), `${tool.name} repeats ${key} ${text.slice(0, 60)}`).toBe(false)
          }
          seen.add(text)
        }
      }
    }
  })

  it("carry no bounds or tuples that say nothing", async () => {
    const tools = await allTools()
    for (const tool of tools) {
      for (const { schema: s } of subschemas(tool.inputSchema)) {
        expect(s["maximum"], tool.name).not.toBe(Number.MAX_SAFE_INTEGER)
        expect(s["minimum"], tool.name).not.toBe(Number.MIN_SAFE_INTEGER)
        const prefix = s["prefixItems"]
        if (Array.isArray(prefix)) {
          const same = prefix.every((p) => JSON.stringify(p) === JSON.stringify(prefix[0]))
          expect(same, `${tool.name} has a prefixItems tuple of one repeated type`).toBe(false)
        }
      }
    }
  })

  // An outputSchema obliges structuredContent on every reply (MCP; the SDK client throws
  // without it), and Claude Code shows the model structuredContent instead of the text: measured
  // in 2.1.336 (a probe server's transcript held only the JSON) and read in 2.1.337's code, where
  // content wins only behind the mcp_content_over_structured gate. Revisit when Claude Code shows
  // content over structuredContent by default. JSON replies still follow one contracts schema
  // each (output.ts, json-replies.test.ts).
  it("declare no outputSchema: it would force structuredContent on every reply", async () => {
    const tools = await allTools()
    expect(tools.filter((t) => t.outputSchema !== undefined).map((t) => t.name)).toEqual([])
  })

  it("keep geometry_query's top-level query shorthand working, though only target is advertised", async () => {
    await h.call("geometry_import", { path: example("l-bracket") })
    const { tools } = await h.client.listTools()
    const schema = tools.find((t) => t.name === "geometry_query")?.inputSchema
    expect(Object.keys(schema?.properties ?? {})).not.toContain("query")
    const short = await h.call("geometry_query", { query: { kind: "hole", normal: "+Z" } })
    const long = await h.call("geometry_query", {
      target: { query: { kind: "hole", normal: "+Z" } },
    })
    expect(short.isError).toBe(false)
    expect(short.text).toBe(long.text)
  })
})

describe("replies", () => {
  it("keep the readable text alone by default, without structuredContent", async () => {
    await h.call("geometry_import", { path: example("l-bracket") })
    const reply = await h.call("study_snapshot")
    expect(reply.text).toMatch(/^Study /)
    expect(reply.structured).toBeUndefined()
  })

  it("carry structuredContent and the same JSON as text when format is json", async () => {
    const reply = await h.call("study_snapshot", { format: "json" })
    expect(reply.structured).toEqual(JSON.parse(reply.text))
    const check = await h.call("study_check", { format: "json" })
    expect(check.structured).toEqual(JSON.parse(check.text))
  })

  it("answer a json-format error in the shape loadpath --json uses", async () => {
    const reply = await h.call("results_summary", { format: "json" })
    expect(reply.isError).toBe(true)
    const expected = {
      ok: false,
      error: {
        code: "NoResults",
        message: expect.any(String),
        fix: expect.any(String),
        retry: "after-fix",
      },
    }
    expect(JSON.parse(reply.text)).toMatchObject(expected)
    expect(reply.structured).toMatchObject(expected)
  })

  it("link the file study_save wrote", async () => {
    // Inside the study folder: an agent may not write elsewhere (PathOutsideStudy).
    const path = join(mkdtempSync(join(h.workDir, "save-")), "bracket.loadpath.json")
    const reply = await h.call("study_save", { path })
    expect(reply.isError).toBe(false)
    expect(reply.links).toEqual([
      {
        uri: pathToFileURL(path).href,
        name: "bracket.loadpath.json",
        mimeType: "application/json",
      },
    ])
  })
})

describe("study_apply after a run", () => {
  it("says the last results no longer match the setup, so the agent runs again before quoting them", async () => {
    const c = await connect()
    try {
      await c.call("geometry_import", { path: example("l-bracket") })
      await c.call("study_apply", { commands: BRACKET_SETUP })
      const before = await c.call("study_apply", {
        commands: [{ cmd: "study.set", targetSafetyFactor: 2 }],
      })
      expect(before.text).not.toContain("Results:")
      await c.call("study_run")
      const changed = await c.call("study_apply", {
        commands: [{ cmd: "item.update", id: "load-1", patch: { value: "600 N" } }],
      })
      expect(changed.text).toMatch(
        /\nResults: the last run no longer matches this setup\. Run study_run again before quoting its numbers\.$/,
      )
      const dry = await c.call("study_apply", {
        commands: [{ cmd: "item.update", id: "load-1", patch: { value: "700 N" } }],
        dry_run: true,
      })
      expect(dry.text).not.toContain("Results:")
    } finally {
      await c.close()
    }
  })
})

describe("cancelled requests", () => {
  it("stop sending progress for a study_run the client cancelled, and leave the run going", async () => {
    const c = await connect({ waitMs: 120_000 })
    try {
      await c.call("geometry_import", { path: example("l-bracket") })
      await c.call("study_apply", { commands: BRACKET_SETUP })
      const controller = new AbortController()
      let progressAfterAbort = 0
      let eventsAfterAbort = 0
      const firstProgress = new Promise<void>((resolve) => {
        const stop = c.session.subscribe((e) => {
          if (e.type !== "run.progress") return
          stop()
          resolve()
        })
      })
      const counting = c.session.subscribe((e) => {
        if (e.type === "run.progress" && controller.signal.aborted) eventsAfterAbort += 1
      })
      c.onServerMessage((m) => {
        if (m.method === "notifications/progress" && controller.signal.aborted) {
          progressAfterAbort += 1
        }
      })
      const call = c.call("study_run", {}, () => undefined, controller.signal)
      await firstProgress
      controller.abort()
      await expect(call).rejects.toThrow()
      let reply = await c.call("results_summary")
      for (let i = 0; i < 600 && reply.text.startsWith("still running:"); i++) {
        reply = await c.call("results_summary")
      }
      counting()
      // The run went on to its result and kept emitting progress; none reached the client.
      expect(reply.text).toMatch(/^(PASS|FAIL), quality /)
      expect(eventsAfterAbort).toBeGreaterThan(0)
      expect(progressAfterAbort).toBe(0)
    } finally {
      await c.close()
    }
  })
})

describe("tool list", () => {
  it("is the documented 24 tools bridged to the app, 20 headless", () => {
    expect(toolsFor("bridged").length).toBe(24)
    expect(toolsFor("headless").length).toBe(20)
  })
})
