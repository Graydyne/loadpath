// The README hero's terminal: drives the bundled robot arm link sample through Loadpath's real
// MCP server, the way a coding agent does, and records each tool call and its reply in
// src/link/render/mcp.json. It starts its own `loadpath serve` on a free port with a scratch
// study folder and home, runs `loadpath mcp --connect` against it as Claude Code would, sends the
// sample's own setup in two study_apply calls (the fixture, then the load), then study_run, and
// stops the server. Run it with `npm run transcript:link` (needs .tools/env, as the app does).
import { spawn } from "node:child_process"
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createInterface } from "node:readline"
import { fileURLToPath } from "node:url"

const HERE = fileURLToPath(new URL("../../", import.meta.url))
const REPO = join(HERE, "../..")
const CLI = join(REPO, "apps/cli/bin/loadpath.js")
const OUT = join(HERE, "src/link/render/mcp.json")

const study = JSON.parse(readFileSync(join(REPO, "examples/robot-arm-link.loadpath.json"), "utf8"))
const commands = study.items.map((i) => i.command)
/** @type {readonly (readonly [string, Record<string, unknown>])[]} */
const CALLS = [
  ["geometry_import", { path: "robot-arm-link.step" }],
  [
    "study_apply",
    { commands: [study.material, ...commands.filter((c) => c.cmd === "support.add")] },
  ],
  [
    "study_apply",
    {
      commands: [
        ...commands.filter((c) => c.cmd === "load.add"),
        {
          cmd: "study.set",
          name: study.name,
          targetSafetyFactor: study.analysis.criteria.targetSafetyFactor,
        },
      ],
    },
  ],
  ["study_run", {}],
]

const freePort = () =>
  new Promise((resolve, reject) => {
    const s = createServer()
    s.on("error", reject)
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address()
      s.close(() => resolve(port))
    })
  })

const scratch = mkdtempSync(join(tmpdir(), "lp-hero-mcp-"))
const work = join(scratch, "work")
const home = join(scratch, "home")
mkdirSync(work)
mkdirSync(home)
copyFileSync(join(REPO, "examples/robot-arm-link.step"), join(work, "robot-arm-link.step"))

const port = await freePort()
const env = { ...process.env, LOADPATH_HOME: home }
const serve = spawn(process.execPath, [CLI, "serve", "--port", String(port), "--workdir", work], {
  env,
  stdio: ["ignore", "ignore", "pipe"],
})
const ready = new Promise((resolve, reject) => {
  serve.stderr.on("data", (d) => String(d).includes(`ws://127.0.0.1:${port}/`) && resolve())
  serve.on("exit", (code) => reject(new Error(`loadpath serve exited with ${code}`)))
})

try {
  await ready
  const mcp = spawn(
    process.execPath,
    [CLI, "mcp", "--connect", `127.0.0.1:${port}`, "--wait", "900"],
    {
      env,
      stdio: ["pipe", "pipe", "ignore"],
    },
  )
  const waiting = new Map()
  createInterface({ input: mcp.stdout }).on("line", (line) => {
    const r = JSON.parse(line)
    if (r.id !== undefined) waiting.get(r.id)?.(r)
  })
  let seq = 0
  const request = (method, params) =>
    new Promise((resolve) => {
      const id = ++seq
      waiting.set(id, resolve)
      mcp.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`)
    })
  await request("initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "claude-code", version: "hero" },
  })
  mcp.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`)

  const calls = []
  for (const [name, args] of CALLS) {
    const r = await request("tools/call", { name, arguments: args })
    const text = r.result?.content?.map((c) => c.text).join("\n") ?? ""
    if (r.error !== undefined || r.result?.isError || text.startsWith("still running"))
      throw new Error(`${name}: ${JSON.stringify(r).slice(0, 800)}`)
    calls.push({ name, args, reply: text })
  }
  mcp.stdin.end()
  writeFileSync(OUT, `${JSON.stringify({ calls }, null, 2)}\n`)
  process.stdout.write(`wrote ${OUT}\n`)
} catch (e) {
  console.error(e)
  process.exitCode = 1
} finally {
  serve.kill()
  rmSync(scratch, { recursive: true, force: true })
}
