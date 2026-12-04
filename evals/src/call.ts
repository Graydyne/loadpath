#!/usr/bin/env node
// An agent's way into an external eval run: one Loadpath tool call per run of this script.
//
//   node evals/src/call.ts <task folder> <tool> ['<json arguments>']
//   node evals/src/call.ts <task folder> tools        the server's instructions and tools
//
// It reads the folder's .eval-connection.json (written by `eval external`), posts the call to the
// harness, prints the reply and exits 1 when the tool reported an error. No dependencies, so any
// agent with a shell can run it.
import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { CONNECTION_FILE, type Connection } from "./connection.ts"

const [dir, tool, rawArgs] = process.argv.slice(2)
if (dir === undefined || tool === undefined) {
  process.stderr.write("usage: node evals/src/call.ts <task folder> <tool> ['<json arguments>']\n")
  process.exit(2)
}
const connection = JSON.parse(
  readFileSync(join(resolve(dir), CONNECTION_FILE), "utf8"),
) as Connection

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
  const json = (await res.json()) as { error?: string }
  if (!res.ok) throw new Error(json.error ?? `HTTP ${res.status}`)
  return json
}

if (tool === "tools") {
  const d = (await post("/tools", { task: connection.task })) as {
    instructions: string
    tools: { name: string; description: string; inputSchema: unknown }[]
  }
  process.stdout.write(`${d.instructions}\n\nTools:\n`)
  for (const t of d.tools)
    process.stdout.write(
      `\n## ${t.name}\n${t.description}\nArguments: ${JSON.stringify(t.inputSchema)}\n`,
    )
} else {
  const r = (await post("/call", { task: connection.task, tool, args })) as {
    isError: boolean
    text: string
  }
  process.stdout.write(`${r.text}\n`)
  process.exitCode = r.isError ? 1 : 0
}
