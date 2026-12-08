#!/usr/bin/env node
// The agent of a demo take: runs a steps file against the session `record-demo.ts` is recording,
// its prelude first (cut from the video) and then its steps,
// through Loadpath's own agent channel (`loadpath mcp --connect`, MCP over stdio), so the app shows
// the agent's cursor and presence exactly as it does for Claude Code. It logs each call to the
// work folder's agent-events.jsonl (the recorder paces the cut from it) and writes `done` at the end.
//
//   node scripts/demo-agent.ts --work <work dir> [--steps scripts/demo-agent-steps.json]
//
// It waits up to 2 minutes for the recorder's connection.json, so it can start at the same time.
// Each reply is printed, so whoever runs it reads what the agent would read.
import { spawn } from "node:child_process"
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { createInterface } from "node:readline"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import {
  type AgentEvent,
  type Connection,
  type Step,
  CONNECTION_FILE,
  DONE_FILE,
  EVENTS_FILE,
  field,
  isNumber,
  optionalField,
  parseAgentSteps,
  parseConnection,
  personDone,
  personRequest,
} from "./demo-protocol.ts"

const ROOT = fileURLToPath(new URL("..", import.meta.url))
const { values: opts } = parseArgs({
  options: {
    work: { type: "string" },
    steps: { type: "string", default: join(ROOT, "scripts/demo-agent-steps.json") },
  },
})
if (opts.work === undefined) throw new Error("--work <dir> is required: the recorder's work folder")
const work = resolve(opts.work)
const plan = parseAgentSteps(JSON.parse(readFileSync(resolve(opts.steps), "utf8")), opts.steps)
const log = (text: string) => process.stdout.write(`${text}\n`)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

let connection: Connection | undefined
for (let i = 0; i < 1200 && connection === undefined; i++) {
  try {
    connection = parseConnection(JSON.parse(readFileSync(join(work, CONNECTION_FILE), "utf8")))
  } catch {
    await sleep(100) // the recorder has not written it yet
  }
}
if (connection === undefined) throw new Error(`no ${CONNECTION_FILE} in ${work} after 2 minutes`)

// `loadpath mcp --connect` finds the token in LOADPATH_HOME/agent-token-<port> by itself.
const mcp = spawn(
  process.execPath,
  [
    join(ROOT, "apps/cli/bin/loadpath.js"),
    "mcp",
    "--connect",
    `127.0.0.1:${connection.port}`,
    // study_run answers when the solve ends, not "still running" after the default 50 s.
    "--wait",
    "300",
  ],
  {
    env: { ...process.env, LOADPATH_HOME: connection.loadpathHome },
    stdio: ["pipe", "pipe", "inherit"],
  },
)
const done = (status: string) => {
  writeFileSync(join(work, DONE_FILE), `${status}\n`)
  mcp.stdin.end() // stdin closing ends `loadpath mcp`
}

// ── JSON-RPC over stdio, one message per line ─────────────────────────────────────────────────
interface RpcReply {
  readonly id?: number
  readonly result?: unknown
  readonly error?: { readonly message: string }
}
const parseReply = (json: unknown): RpcReply => {
  const result = field(json, "result")
  const error = field(json, "error")
  return {
    ...optionalField(json, "id", "a reply", isNumber),
    ...(result === undefined ? {} : { result }),
    ...(error === undefined ? {} : { error: { message: String(field(error, "message")) } }),
  }
}
let seq = 0
const waiting = new Map<number, (reply: RpcReply) => void>()
createInterface({ input: mcp.stdout }).on("line", (line) => {
  const reply = parseReply(JSON.parse(line))
  if (reply.id !== undefined) waiting.get(reply.id)?.(reply)
})
const request = (method: string, params: unknown) =>
  new Promise<RpcReply>((ok) => {
    const id = ++seq
    waiting.set(id, ok)
    mcp.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`)
  })
const notify = (method: string) =>
  mcp.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method })}\n`)

/** A tool result's text blocks, joined. */
const text = (result: unknown): string => {
  const content: unknown = field(result, "content")
  return (Array.isArray(content) ? content : [])
    .flatMap((c: unknown) => {
      const t = field(c, "text")
      return field(c, "type") === "text" && typeof t === "string" && t !== "" ? [t] : []
    })
    .join("\n")
}

const event = (e: AgentEvent) => appendFileSync(join(work, EVENTS_FILE), `${JSON.stringify(e)}\n`)

// clientInfo.name "claude-code": the app names the agent the way it names Claude Code.
const init = await request("initialize", {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "claude-code", version: "demo" },
})
if (init.error !== undefined) throw new Error(`initialize: ${init.error.message}`)
notify("notifications/initialized")

log(`request: ${plan.request}\n`)

/** Run one step: a tool call through the agent channel, or a click the recorder makes for the person. */
let personSeq = 0
const runStep = async (step: Step, id: string): Promise<boolean> => {
  if ("person" in step) {
    const n = ++personSeq
    log(`── ${step.note} (person: click ${step.person.click})`)
    event({ at: Date.now(), kind: "person", id, click: step.person.click })
    writeFileSync(join(work, personRequest(n)), JSON.stringify(step.person))
    for (let i = 0; i < 600 && !existsSync(join(work, personDone(n))); i++) await sleep(100)
    const answer = existsSync(join(work, personDone(n)))
      ? readFileSync(join(work, personDone(n)), "utf8").trim()
      : "no answer from the recorder in 60 s"
    log(`${answer}\n`)
    return answer === "ok"
  }
  log(`── ${step.note} (${step.tool})`)
  event({ at: Date.now(), kind: "tool-use", id, tool: step.tool, input: step.args })
  const reply = await request("tools/call", { name: step.tool, arguments: step.args })
  const isError = reply.error !== undefined || field(reply.result, "isError") === true
  event({ at: Date.now(), kind: "tool-result", id, tool: step.tool, isError })
  log(`${reply.error?.message ?? text(reply.result)}\n`)
  return !isError || ("optional" in step && step.optional === true)
}

let failed: string | undefined
for (const [i, step] of (plan.prelude ?? []).entries()) {
  if (!(await runStep(step, `prelude-${i + 1}`))) {
    failed = `prelude step ${i + 1} (${step.note}) failed`
    break
  }
}
if (failed === undefined) {
  // The prelude sets the scene; the video starts here.
  await sleep(500)
  event({ at: Date.now(), kind: "clip-start" })
  await sleep(plan.pauseMs)
  for (const [i, step] of plan.steps.entries()) {
    if (!(await runStep(step, `step-${i + 1}`))) {
      failed = `step ${i + 1} (${step.note}) failed`
      break
    }
    await sleep(step.holdMs ?? plan.pauseMs)
  }
}
done(failed === undefined ? "ok" : `failed: ${failed}`)
log(failed ?? "done")
process.exitCode = failed === undefined ? 0 : 1
