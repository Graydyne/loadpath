#!/usr/bin/env node
// Loadpath from a shell: one tool call per run of this script, which sits in the study folder.
//
//   node call.ts <tool> ['<json arguments>']
//   node call.ts tools        the server's instructions and tools
//
// It reads the connection beside it, posts the call, prints the reply and exits 1 when the tool
// reported an error. No dependencies beyond the file beside it, so any agent with a shell can run it.
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { CONNECTION_FILE, field, parseConnection, text } from "./connection.ts"

const [tool, rawArgs] = process.argv.slice(2)
if (tool === undefined) {
  process.stderr.write("usage: node call.ts <tool> ['<json arguments>']\n")
  process.exit(2)
}
const connection = parseConnection(
  JSON.parse(readFileSync(join(import.meta.dirname, CONNECTION_FILE), "utf8")),
)

let args: unknown = {}
try {
  args = rawArgs === undefined ? {} : JSON.parse(rawArgs)
} catch (error) {
  process.stderr.write(`the arguments are not JSON: ${String(error)}\n`)
  process.exit(2)
}

const post = async (path: string, body: unknown): Promise<unknown> => {
  const res = await fetch(`${connection.url}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${connection.token}`, "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  const json: unknown = await res.json()
  if (!res.ok) {
    const error = field(json, "error")
    throw new Error(typeof error === "string" ? error : `HTTP ${res.status}`)
  }
  return json
}

if (tool === "tools") {
  const d = await post("/tools", { task: connection.task })
  process.stdout.write(`${text(d, "instructions", "the reply")}\n\nTools:\n`)
  const tools: unknown = field(d, "tools")
  for (const t of Array.isArray(tools) ? tools : []) {
    const name = text(t, "name", "a tool")
    const description = text(t, "description", name)
    const input = JSON.stringify(field(t, "inputSchema"))
    process.stdout.write(`\n## ${name}\n${description}\nArguments: ${input}\n`)
  }
} else {
  const r = await post("/call", { task: connection.task, tool, args })
  process.stdout.write(`${text(r, "text", "the reply")}\n`)
  process.exitCode = field(r, "isError") === false ? 0 : 1
}
