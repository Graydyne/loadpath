import { copyFile, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { withTempDir } from "@loadpath/temp"
import { Client } from "@modelcontextprotocol/client"
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio"
import { loadpathServer } from "./session.ts"
import { EXAMPLES_DIR } from "./task.ts"

/*
 * What the Loadpath MCP surface costs an agent's context, without a model: the size of every
 * tool definition (what tools/list puts in the prompt), the server instructions, and the reply
 * to each call of a fixed transcript (the bracket of scenario 1, set up, run, read and reported).
 * Sizes are characters and an estimate of tokens (characters / 4); an exact count needs a
 * tokenizer, which this package deliberately does not ship. Compare two runs of this script, not
 * its numbers with a model's billed usage.
 */

const HELP = `Usage: bun run --cwd evals measure [--out <file.json>]

Start loadpath mcp --headless, list its tools and run a fixed transcript on examples/l-bracket.step.
Prints a table of characters and estimated tokens per tool definition and per reply; --out also
writes every definition and reply as JSON.`

const tokens = (chars: number) => Math.ceil(chars / 4)

/** One call of the transcript: the tool, its arguments, and a label for the table. */
interface Step {
  readonly label: string
  readonly tool: string
  readonly args: Readonly<Record<string, unknown>>
}

const BRACKET_SETUP = [
  { cmd: "selection.name", name: "holes.mount", target: { query: { kind: "hole", normal: "+Z" } } },
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "support.add", kind: "fixed", target: "holes.mount[*]", name: "Bolt holes" },
  { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
  { cmd: "study.set", targetSafetyFactor: 2, maxDisplacement: "0.5 mm" },
  { cmd: "mesh.set", size: "4 mm" },
]

export const TRANSCRIPT: readonly Step[] = [
  { label: "skill_reference", tool: "skill_reference", args: {} },
  { label: "commands_describe (all)", tool: "commands_describe", args: {} },
  { label: "commands_describe load.add", tool: "commands_describe", args: { name: "load.add" } },
  { label: "geometry_import", tool: "geometry_import", args: { path: "l-bracket.step" } },
  { label: "geometry_query (list all)", tool: "geometry_query", args: {} },
  {
    label: "geometry_query holes",
    tool: "geometry_query",
    args: { target: { query: { kind: "hole" } } },
  },
  {
    label: "study_apply (error: bare number)",
    tool: "study_apply",
    args: { commands: [{ cmd: "load.add", kind: "force", target: "face.top", value: 500 }] },
  },
  {
    label: "study_apply dry_run",
    tool: "study_apply",
    args: { commands: BRACKET_SETUP, dry_run: true },
  },
  { label: "study_apply", tool: "study_apply", args: { commands: BRACKET_SETUP } },
  { label: "study_check", tool: "study_check", args: {} },
  { label: "study_snapshot", tool: "study_snapshot", args: {} },
  { label: "study_snapshot json", tool: "study_snapshot", args: { format: "json" } },
  { label: "study_run", tool: "study_run", args: {} },
  { label: "results_summary", tool: "results_summary", args: {} },
  { label: "results_summary json", tool: "results_summary", args: { format: "json" } },
  { label: "results_probe hole1", tool: "results_probe", args: { at: "hole1" } },
  {
    label: "results_render vonMises",
    tool: "results_render",
    args: { field: "vonMises", view: "iso" },
  },
  { label: "report_export", tool: "report_export", args: { path: "report.html" } },
  { label: "study_save", tool: "study_save", args: { path: "bracket.loadpath.json" } },
  {
    label: "history_undo",
    tool: "history_undo",
    args: { steps: 1 },
  },
]

export interface Measured {
  readonly label: string
  readonly chars: number
  readonly tokens: number
  /** Base64 characters of images in the reply (counted apart: clients bill images differently). */
  readonly imageChars?: number
  readonly isError?: boolean
}

const main = async (): Promise<number> => {
  const { values } = parseArgs({
    options: {
      out: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  })
  if (values.help === true) {
    process.stdout.write(`${HELP}\n`)
    return 0
  }
  return withTempDir("loadpath-measure-", (workDir) => measureIn(workDir, values.out))
}

const measureIn = async (workDir: string, out: string | undefined): Promise<number> => {
  await copyFile(join(EXAMPLES_DIR, "l-bracket.step"), join(workDir, "l-bracket.step"))
  const spec = loadpathServer(workDir)
  const client = new Client({ name: "loadpath-measure", version: "1.0.0" })
  await client.connect(
    new StdioClientTransport({ command: spec.command, args: [...spec.args], cwd: workDir }),
  )
  const { tools } = await client.listTools()
  // What an agent's prompt holds per tool: its name, description and input schema.
  const definitions: Measured[] = tools.map((t) => {
    const chars = JSON.stringify({
      name: t.name,
      description: t.description,
      input_schema: t.inputSchema,
      ...(t.outputSchema === undefined ? {} : { output_schema: t.outputSchema }),
    }).length
    return { label: t.name, chars, tokens: tokens(chars) }
  })
  const instructions = client.getInstructions() ?? ""
  const replies: Measured[] = []
  const raw: unknown[] = []
  for (const step of TRANSCRIPT) {
    const result = await client.callTool(
      { name: step.tool, arguments: { ...step.args } },
      { timeout: 600_000 },
    )
    // What reaches the model: the text blocks (structuredContent is for code, and clients that
    // understand it may show it instead of the text, never both).
    const textChars = result.content.reduce(
      (n, c) => n + (c.type === "text" ? c.text.length : 0),
      0,
    )
    const imageChars = result.content.reduce(
      (n, c) => n + (c.type === "image" ? c.data.length : 0),
      0,
    )
    replies.push({
      label: step.label,
      chars: textChars,
      tokens: tokens(textChars),
      ...(imageChars > 0 ? { imageChars } : {}),
      ...(result.isError === true ? { isError: true } : {}),
    })
    raw.push({ step, result })
  }
  await client.close()

  const defTotal = definitions.reduce((n, d) => n + d.chars, 0)
  const rows = [
    ["tool definitions", "chars", "~tokens"],
    ...definitions.map((d) => [d.label, String(d.chars), String(d.tokens)]),
    ["ALL DEFINITIONS", String(defTotal), String(tokens(defTotal))],
    ["instructions", String(instructions.length), String(tokens(instructions.length))],
    ["", "", ""],
    ["replies", "chars", "~tokens"],
    ...replies.map((r) => [
      `${r.label}${r.isError === true ? " (error)" : ""}${r.imageChars === undefined ? "" : ` (+image ${r.imageChars} b64 chars)`}`,
      String(r.chars),
      String(r.tokens),
    ]),
  ]
  const width = Math.max(...rows.map((r) => r[0]?.length ?? 0))
  for (const r of rows)
    process.stdout.write(
      `${(r[0] ?? "").padEnd(width)}  ${(r[1] ?? "").padStart(7)}  ${(r[2] ?? "").padStart(7)}\n`,
    )
  if (out !== undefined) {
    await writeFile(
      resolve(out),
      `${JSON.stringify({ definitions, instructions, tools, replies, raw }, null, 2)}\n`,
    )
  }
  return 0
}

if (import.meta.main === true || process.argv[1]?.endsWith("measure.ts") === true) {
  process.exitCode = await main()
}
