import { type JsonSchemaObject, commandCatalog, isMutatingCommandName } from "@loadpath/contracts"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { SKILL_URI, TOOLS, instructionsFor, toolsFor } from "../src/index.ts"
import { hoistRepeats } from "../src/schemas.ts"
import { HEADLESS, type Harness, connect, example, schemaIssues } from "./harness.ts"

/*
 * The tool surface without solving anything: names, schemas generated from the catalog,
 * instructions, resources, prompts and the error shape.
 */

let h: Harness
beforeAll(async () => {
  h = await connect()
})
afterAll(() => h.close())

const validate = async (schema: JsonSchemaObject | undefined, value: unknown) => {
  if (schema === undefined) throw new Error("no such tool")
  return (await schemaIssues(schema, value)).map((i) => i.message)
}

/** Tools that send exactly one command take that command's fields. */
const SINGLE: Readonly<Record<string, string>> = {
  geometry_import: "geometry.import",
  geometry_query: "geometry.query",
  results_probe: "results.probe",
  results_render: "results.render",
  results_list: "results.list",
  study_sweep: "study.sweep",
  report_export: "report.export",
  study_save: "study.save",
  study_open: "study.open",
}

describe("tools/list", () => {
  it("lists every tool with a name every client accepts", async () => {
    const app = await connect({ app: true })
    const { tools } = await app.client.listTools()
    await app.close()
    expect(tools.map((t) => t.name).toSorted()).toEqual(TOOLS.map((t) => t.name).toSorted())
    for (const tool of tools) {
      // Anthropic and OpenAI tool names: no dots, at most 64 characters.
      expect(tool.name).toMatch(/^[a-z][a-z0-9_]{0,63}$/)
      expect(tool.inputSchema.type).toBe("object")
      expect(tool.description?.length ?? 0).toBeGreaterThan(80)
      expect(tool.annotations?.title).toBeTruthy()
    }
  })

  it("generates single-command schemas from the catalog: every catalog example validates", async () => {
    const { tools } = await h.client.listTools()
    for (const [tool, command] of Object.entries(SINGLE)) {
      const schema = tools.find((t) => t.name === tool)?.inputSchema
      const spec = commandCatalog.find((c) => c.name === command)
      expect(schema, tool).toBeDefined()
      for (const { cmd: _cmd, ...catalogExample } of spec?.examples ?? []) {
        // geometry_query advertises one form: the command's {"query": …} shorthand as a target.
        const { query, ...rest } = catalogExample as Readonly<Record<string, unknown>>
        const fields =
          tool === "geometry_query" && query !== undefined
            ? { ...rest, target: { query } }
            : catalogExample
        expect(await validate(schema, fields), `${tool} ${JSON.stringify(fields)}`).toEqual([])
      }
      expect(await validate(schema, { bogus: 1 }), tool).not.toEqual([])
    }
  })

  it("accepts every setup example in one study_apply call and rejects read commands", async () => {
    const { tools } = await h.client.listTools()
    const schema = tools.find((t) => t.name === "study_apply")?.inputSchema
    const setup = commandCatalog
      .filter((c) => isMutatingCommandName(c.name) && c.name !== "geometry.import")
      .flatMap((c) => c.examples)
    expect(await validate(schema, { commands: setup })).toEqual([])
    expect(await validate(schema, { commands: [{ cmd: "study.run" }] })).not.toEqual([])
    // geometry.import reads a file, so study_apply refuses it: its schema does not offer it.
    expect(
      await validate(schema, { commands: [{ cmd: "geometry.import", path: "part.step" }] }),
    ).not.toEqual([])
  })
})

describe("instructions and references", () => {
  it("names only the tools the session lists, headless and bridged", async () => {
    const app = await connect({ app: true })
    for (const [mode, client] of [
      ["headless", h.client],
      ["bridged", app.client],
    ] as const) {
      const text = client.getInstructions() ?? ""
      // Every word that could be a tool name, one-word names like "tabs" included.
      const words = new Set(text.match(/\b[a-z][a-z_]*\b/g) ?? [])
      const named = TOOLS.map((t) => t.name).filter((n) => words.has(n))
      const listed = new Set(toolsFor(mode).map((t) => t.name))
      expect(
        named.filter((n) => !listed.has(n)),
        mode,
      ).toEqual([])
      // And no snake_case word that is not a tool at all.
      const snake = [...words].filter((w) => w.includes("_"))
      expect(
        snake.filter((w) => !TOOLS.some((t) => t.name === w)),
        mode,
      ).toEqual([])
    }
    expect(app.client.getInstructions()).toContain("tabs tool")
    await app.close()
    expect(h.client.getInstructions()).toContain("Backend: headless session")
  })

  it("serves the skill as a resource and a tool, naming only real tools", async () => {
    const { resources } = await h.client.listResources()
    expect(resources.map((r) => r.uri)).toEqual([SKILL_URI])
    const read = await h.client.readResource({ uri: SKILL_URI })
    const doc = read.contents[0] && "text" in read.contents[0] ? read.contents[0].text : ""
    expect(doc).toContain("Worked example 3")
    const tool = await h.call("skill_reference")
    // A headless session's first reply also says that no app shows it (app-arrives.test.ts).
    expect(tool.text.startsWith(doc)).toBe(true)
    const tools = new Set(toolsFor("headless").map((t) => t.name))
    const named = new Set(doc.match(/`([a-z]+_[a-z_]+)\b/g)?.map((n) => n.slice(1)) ?? [])
    expect([...named].filter((n) => !tools.has(n))).toEqual([])
  })

  it("fills prompts", async () => {
    const { prompts } = await h.client.listPrompts()
    expect(prompts.map((p) => p.name)).toEqual(["check-part", "lighten-part"])
    const got = await h.client.getPrompt({
      name: "check-part",
      arguments: { part: "hook.step", situation: "holds a 5 kg bag" },
    })
    const message = got.messages[0]?.content
    expect(message?.type === "text" ? message.text : "").toContain("holds a 5 kg bag")
  })

  it("describes commands from the catalog", async () => {
    const all = await h.call("commands_describe")
    expect(all.text.split("\n").length).toBe(commandCatalog.length + 2)
    const one = await h.call("commands_describe", { name: "load.add" })
    expect(one.text).toContain("setup command")
    expect(one.text).toContain('"kind":"force"')
  })

  it("hoists repeated subschemas so each shape is read once, and every example still validates", async () => {
    for (const spec of commandCatalog) {
      const hoisted = hoistRepeats(spec.jsonSchema)
      for (const e of spec.examples)
        expect(await validate(hoisted, e), `${spec.name} ${JSON.stringify(e)}`).toEqual([])
      expect(await validate(hoisted, { cmd: spec.name, bogus: 1 }), spec.name).not.toEqual([])
    }
    const loadAdd = commandCatalog.find((c) => c.name === "load.add")?.jsonSchema
    const before = JSON.stringify(loadAdd).length
    if (loadAdd === undefined) throw new Error("the catalog has no load.add")
    const after = JSON.stringify(hoistRepeats(loadAdd)).length
    expect(after).toBeLessThan(before / 2)
  })
})

describe("errors", () => {
  it("returns tool errors with the message and the fix verbatim", async () => {
    const reply = await h.call("geometry_query")
    expect(reply.isError).toBe(true)
    expect(reply.text).toMatch(/^NoGeometry: /)
    expect(reply.text).toContain("No part yet, so there is nothing to query.")
    expect(reply.text).toContain("\nFix: Import one with geometry_import")
    expect(reply.text).toMatch(/\nRetry: after-fix$/)
  })

  it("tells the agent never to retry an MCP-layer error that only the user can fix", async () => {
    const reply = await h.call("study_apply", { commands: [{ cmd: "study.run" }] })
    expect(reply.text).toMatch(/\nRetry: never$/)
  })

  it("says in its instructions when to retry", () => {
    expect(instructionsFor(HEADLESS)).toContain("Retry only when error.retry is safe")
  })

  it("rejects a command without units before anything runs, with the field and a valid example", async () => {
    await h.call("geometry_import", { path: example("l-bracket") })
    const reply = await h.call("study_apply", {
      commands: [
        { cmd: "load.add", kind: "force", target: "face.top", value: "500", direction: "-Z" },
      ],
    })
    expect(reply.isError).toBe(true)
    expect(reply.text).toContain("commands[0] (load.add)")
    expect(reply.text).toContain('"500" has no unit')
    expect(reply.text).toContain('Fix: Write a force or a mass with its unit, e.g. "500 N"')
  })

  it("tells the agent which tool to use for a non-setup command", async () => {
    const reply = await h.call("study_apply", { commands: [{ cmd: "study.run" }] })
    expect(reply.isError).toBe(true)
    expect(reply.text).toContain("NotASetupCommand")
    expect(reply.text).toContain("Use the study_run tool")
  })

  it("sends study_run with converge: true as study.converge, with its region and finer", async () => {
    const none = await h.call("study_run", { converge: true, region: "peak", finer: true })
    expect(none.isError).toBe(true)
    expect(none.text).toMatch(/^MeshStudyUnavailable: /)
    const wrong = await h.call("study_run", { converge: true, region: "hole" })
    expect(wrong.isError).toBe(true)
    expect(wrong.text).toContain("region")
  })

  it("names an unknown tool and lists the real ones", async () => {
    const reply = await h.call("study.run")
    expect(reply.isError).toBe(true)
    expect(reply.text).toContain("study_run")
  })
})

describe("study_check with expect", () => {
  it("reports how the setup differs from the request, and the setup in words with handles", async () => {
    const c = await connect()
    try {
      await c.call("geometry_import", { path: example("l-bracket") })
      await c.call("study_apply", {
        commands: [
          { cmd: "material.assign", material: "al-6061-t6" },
          { cmd: "support.add", kind: "fixed", target: { names: ["hole1", "hole3"] } },
          { cmd: "load.add", kind: "force", target: "hole2", value: "1 N", direction: "+Y" },
        ],
      })
      const pull = { kind: "force", value: "1 kN", direction: "+Y", on: "hole2" }
      const reply = await c.call("study_check", { expect: { loads: [pull] } })
      expect(reply.isError).toBe(false)
      expect(reply.text).toMatch(/error LoadValueMismatch: .*1,000× too small/)
      expect(reply.text).toContain(
        "Held fixed at the left hole in the base (hole1) and the right hole in the base (hole3).",
      )
      const wrong = await c.call("study_check", { expect: { loads: [{ ...pull, on: "hole9" }] } })
      expect(wrong.isError).toBe(true)
      expect(wrong.text).toMatch(/^SelectorUnresolved: expect\.loads\[0\]\.on/)
    } finally {
      await c.close()
    }
  })
})

describe("the tool list follows the connection", () => {
  // The tools that act on the app: its view and its study tabs.
  const VIEW_TOOLS = ["selection_set", "tabs", "view_focus", "view_set"]

  it("lists the view and tab tools only when bridged to the app", async () => {
    const headless = (await h.client.listTools()).tools.map((t) => t.name)
    expect(headless.filter((n) => VIEW_TOOLS.includes(n))).toEqual([])
    expect(headless.length).toBe(TOOLS.length - VIEW_TOOLS.length)
    const app = await connect({ app: true })
    try {
      const bridged = (await app.client.listTools()).tools.map((t) => t.name)
      expect(bridged.filter((n) => VIEW_TOOLS.includes(n)).toSorted()).toEqual(VIEW_TOOLS)
      const all = await app.call("commands_describe")
      expect(all.text).not.toContain("[app]")
    } finally {
      await app.close()
    }
  })

  it("says why headless when an agent calls a view tool anyway", async () => {
    const reply = await h.call("view_focus", { target: "weakest" })
    expect(reply.isError).toBe(true)
    expect(reply.text).toContain("this session is headless")
    expect(reply.text).not.toContain("There is no tool")
  })

  it("marks the commands only the app acts on in commands_describe, and names no hidden tool", async () => {
    const all = await h.call("commands_describe")
    for (const cmd of ["view.focus", "view.set", "selection.set"]) {
      expect(all.text).toContain(`  ${cmd} [app]: `)
    }
    const sent = await h.call("study_apply", { commands: [{ cmd: "view.focus" }] })
    expect(sent.isError).toBe(true)
    expect(sent.text).toContain("this session is headless")
    expect(sent.text).not.toContain("view_focus")
  })
})
