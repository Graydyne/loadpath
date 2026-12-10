import { copyFileSync, mkdirSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { commandSpec, isRecord } from "@loadpath/contracts"
import {
  HOSTILE_VALUES,
  MAX_REPLY_TEXT,
  PATH_PLACEHOLDERS,
  replyProblems,
} from "@loadpath/contracts/testing"
import { tempDir } from "@loadpath/temp/testing"
import { describe, expect, it } from "vitest"
import { TOOLS } from "../src/index.ts"
import { type Harness, type Reply, connect, example } from "./harness.ts"

/*
 * The hostile-input sweep through MCP tool calls, as an agent makes them: for every tool the
 * server lists (bridged to the app, so all of them), each argument alone set to each hostile value
 * JSON can carry, and the same over the example of the first command the tool sends. A reply is
 * an answer or a typed, plain-words error; never an internal error, a stack trace, a hang or a
 * thrown call. A refused call leaves the study and the study folder as they were.
 */

const CALL_MS = 20_000

const within = async (call: Promise<Reply>): Promise<Reply | "hang"> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const hang = new Promise<"hang">((resolve) => {
    timer = setTimeout(() => resolve("hang"), CALL_MS)
  })
  try {
    return await Promise.race([call, hang])
  } finally {
    clearTimeout(timer)
  }
}

const filesIn = (dir: string, prefix = ""): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const name = `${prefix}${entry.name}`
    if (entry.isSymbolicLink()) return [`${name} -> link`]
    if (entry.isDirectory()) return [`${name}/`, ...filesIn(join(dir, entry.name), `${name}/`)]
    return [`${name} ${statSync(join(dir, entry.name)).size}`]
  })

const stateOf = (h: Harness) => {
  const { session: _s, version: _v, agents: _a, ...study } = h.session.snapshot()
  return JSON.stringify(study)
}

/** The error in a tool's text reply: "Code: message", "Fix: ...", "Retry: ...". */
const errorOf = (text: string) => {
  const lines = text.split("\n")
  const at = lines.findIndex((l) => /^[A-Z][A-Za-z]+: /.test(l))
  const head = lines[at] ?? ""
  const code = head.slice(0, head.indexOf(":"))
  const fix = lines.find((l) => l.startsWith("Fix: "))?.slice(5) ?? "(none)"
  return { code, message: head.slice(code.length + 2), fix }
}

const placed = (value: unknown): unknown =>
  value === PATH_PLACEHOLDERS.symlink
    ? "link-out.step"
    : value === PATH_PLACEHOLDERS.directory
      ? "folder.step"
      : value

const SETUP = [
  { cmd: "selection.name", name: "holes.mount", target: { query: { kind: "hole", normal: "+Z" } } },
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "support.add", kind: "fixed", target: "holes.mount[*]", name: "Bolt holes" },
  { cmd: "mesh.set", size: "8 mm" },
]

const fresh = async (): Promise<Harness> => {
  // A tool that waits for the user (a proposal) answers "still waiting" well before CALL_MS.
  const h = await connect({ app: true, waitMs: 2000 })
  copyFileSync(example("l-bracket"), join(h.workDir, "bracket.step"))
  mkdirSync(join(h.workDir, "folder.step"))
  const outside = tempDir("loadpath-hostile-outside-")
  writeFileSync(join(outside, "secret.step"), "not a part\n")
  symlinkSync(join(outside, "secret.step"), join(h.workDir, "link-out.step"))
  const imported = await h.call("geometry_import", { path: "bracket.step" })
  const applied = await h.call("study_apply", { commands: SETUP })
  if (imported.isError || applied.isError) throw new Error(`${imported.text}\n${applied.text}`)
  return h
}

/** Each tool's calls: one argument hostile alone, and over its first command's example. */
const toolCalls = () => [
  ...["x".repeat(100_000), "constructor", "", "study_run\u0000"].map((name) => ({
    label: `a tool named ${JSON.stringify(name.slice(0, 20))}`,
    tool: name,
    args: {},
  })),
  ...TOOLS.flatMap((tool) => {
    const properties = Object.keys(
      isRecord(tool.inputSchema["properties"]) ? tool.inputSchema["properties"] : {},
    )
    const first = tool.sends[0]
    const { cmd: _cmd, ...base } = first === undefined ? {} : commandSpec(first).examples[0]
    const values = HOSTILE_VALUES.filter((x) => x.json)
    return [
      { label: `${tool.name} with no arguments`, tool: tool.name, args: {} },
      { label: `${tool.name} with an unknown argument`, tool: tool.name, args: { ...base, x: 1 } },
      ...properties.flatMap((property) =>
        values.flatMap((x) => [
          {
            label: `${tool.name} ${property} ${x.name}`,
            tool: tool.name,
            args: { [property]: placed(x.value) },
          },
          {
            label: `${tool.name} ${property} ${x.name} over an example`,
            tool: tool.name,
            args: { ...base, [property]: placed(x.value) },
          },
        ]),
      ),
    ]
  }),
]

describe("hostile input through MCP tool calls", () => {
  it("answers or refuses every call in plain words, and a refusal changes nothing", async () => {
    let h = await fresh()
    let before = stateOf(h)
    let files = filesIn(h.workDir)
    const found: string[] = []
    const calls = toolCalls()
    for (const c of calls) {
      let reply: Reply | "hang"
      try {
        reply = await within(h.call(c.tool, c.args))
      } catch (error) {
        found.push(`${c.label}: the call threw ${String(error).slice(0, 160)}`)
        await h.close()
        h = await fresh()
        before = stateOf(h)
        files = filesIn(h.workDir)
        continue
      }
      if (reply === "hang") {
        found.push(`${c.label}: no answer within ${CALL_MS / 1000} s`)
        await h.close()
        h = await fresh()
        before = stateOf(h)
        files = filesIn(h.workDir)
        continue
      }
      if (reply.text.length > 4 * MAX_REPLY_TEXT && reply.isError)
        found.push(`${c.label}: a ${reply.text.length}-character error`)
      if (reply.isError) {
        for (const p of replyProblems(errorOf(reply.text), { tool: c.tool, ...c.args }))
          found.push(`${c.label}: ${p}`)
        if (stateOf(h) !== before) found.push(`${c.label}: refused but the study changed`)
        if (filesIn(h.workDir).join("\n") !== files.join("\n"))
          found.push(`${c.label}: refused but the study folder changed`)
        continue
      }
      if (stateOf(h) === before) {
        files = filesIn(h.workDir)
        continue
      }
      await h.session.execute({ cmd: "history.undo" }, { kind: "human", name: "Maya" })
      if (stateOf(h) !== before) {
        await h.close()
        h = await fresh()
        before = stateOf(h)
      }
      files = filesIn(h.workDir)
    }
    await h.close()
    expect(found).toEqual([])
    expect(calls.length).toBeGreaterThan(1000)
  }, 900_000)
})
