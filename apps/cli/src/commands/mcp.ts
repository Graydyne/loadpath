import { writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { type Backend, createMcpServer, sessionBackend, wsBackend, wsUrl } from "@loadpath/mcp"
import { DEFAULT_SWEEP_LIMIT, type StudySnapshot, createSession } from "@loadpath/server"
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio"
import { Result } from "effect"
import { EXIT, cliError, output, parse, positiveInt, report } from "../cli.ts"
import { mcpSetup } from "./mcp-setup.ts"

export const MCP_HELP = `Usage: loadpath mcp [--connect [host:port]] [--headless] [options]
       loadpath mcp setup <client> [--dry-run]

Serve Loadpath to an AI agent over MCP (stdio). Three modes:
  (default)               Auto: drive the running Loadpath app at 127.0.0.1:7878 if one answers,
                          so the user watches the agent work; otherwise a headless session.
  --connect [host:port]   Always drive the app (default 127.0.0.1:7878). If it is not running yet,
                          every tool says how to start it, and the next call connects.
  --headless              Always use a session inside this process (CI, evals).

Options:
  --workdir <dir>         Study folder for relative paths, headless only (default: current folder)
  --token <secret>        Token of the app's server (or LOADPATH_TOKEN)
  --wait <seconds>        How long study_run, study_sweep and results_summary wait before
                          answering "still running" (default 50; keep it under the client's
                          tool timeout)
  --sweep-limit <n>       Largest study.sweep, headless only (default ${DEFAULT_SWEEP_LIMIT})
  --agent-name <name>     Author name for the agent's changes (default: the MCP client's name)
  --snapshot-out <file>   Keep a JSON snapshot of the study in this file after every change (evals)
  -h, --help              Show this help

Register this server with an agent (idempotent; --dry-run shows the change first):
  loadpath mcp setup <claude|claude-desktop|cursor|codex|gemini>`

/** `--connect` may be given without a value; give it the default before parsing. */
const withConnectDefault = (argv: readonly string[]): string[] =>
  argv.flatMap((arg, i) => {
    if (arg !== "--connect") return [arg]
    const next = argv[i + 1]
    return next === undefined || next.startsWith("-") ? [arg, "127.0.0.1:7878"] : [arg]
  })

const trimmed = (snap: StudySnapshot): unknown => ({
  ...snap,
  geometry:
    snap.geometry.status === "loaded"
      ? {
          ...snap.geometry,
          faces: snap.geometry.faces.length,
          edges: snap.geometry.edges.length,
          tessellation: null,
        }
      : snap.geometry,
})

/** Mirror the study to a file after every session event, for evals and debugging. */
const mirror = (backend: Backend, file: string): (() => Promise<void>) => {
  const write = async () => {
    const snap = await backend.snapshot()
    if (snap.ok) writeFileSync(file, `${JSON.stringify(trimmed(snap.value), null, 2)}\n`)
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  const stop = backend.subscribe(() => {
    clearTimeout(timer)
    timer = setTimeout(() => void write(), 100)
  })
  void write()
  return async () => {
    clearTimeout(timer)
    stop()
    await write()
  }
}

export const mcp = async (argv: readonly string[]): Promise<number> => {
  if (argv[0] === "setup") return mcpSetup(argv.slice(1))
  const args = parse(
    withConnectDefault(argv),
    {
      connect: { type: "string" },
      headless: { type: "boolean", default: false },
      workdir: { type: "string" },
      token: { type: "string" },
      wait: { type: "string" },
      "sweep-limit": { type: "string" },
      "agent-name": { type: "string" },
      "snapshot-out": { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
    "mcp",
  )
  const out = output(false)
  if (Result.isFailure(args)) return report(out, args.failure)
  const { values } = args.success
  if (values.help === true) {
    process.stdout.write(`${MCP_HELP}\n`)
    return EXIT.ok
  }
  if (values.headless === true && values.connect !== undefined) {
    return report(
      out,
      cliError(
        "usage",
        "--headless and --connect contradict each other.",
        "Give one of them, or neither for auto mode.",
      ),
    )
  }
  const wait = positiveInt(values.wait, "--wait", 50)
  if (Result.isFailure(wait)) return report(out, wait.failure)
  const sweepLimit = positiveInt(values["sweep-limit"], "--sweep-limit", DEFAULT_SWEEP_LIMIT)
  if (Result.isFailure(sweepLimit)) return report(out, sweepLimit.failure)
  const token = values.token ?? process.env["LOADPATH_TOKEN"]
  const tokenOption = token === undefined || token === "" ? {} : { token }

  const headless = (): Backend => {
    const workDir = resolve(values.workdir ?? process.cwd())
    return sessionBackend(createSession({ workDir, sweepLimit: sweepLimit.success }), workDir)
  }

  let backend: Backend
  if (values.headless === true) {
    backend = headless()
  } else if (values.connect !== undefined) {
    const bridged = wsBackend({ url: wsUrl(values.connect), ...tokenOption })
    const failed = await bridged.connect()
    if (failed !== null)
      out.note(`loadpath mcp: ${failed.message} Tools will say so until it starts.`)
    backend = bridged
  } else {
    const bridged = wsBackend({
      url: wsUrl("127.0.0.1:7878"),
      connectTimeoutMs: 500,
      ...tokenOption,
    })
    backend = (await bridged.connect()) === null ? bridged : headless()
  }
  out.note(`loadpath mcp: ${backend.describe()}`)

  const stopMirror =
    values["snapshot-out"] === undefined ? null : mirror(backend, resolve(values["snapshot-out"]))
  const server = createMcpServer({
    backend,
    waitMs: wait.success * 1000,
    ...(values["agent-name"] === undefined ? {} : { agentName: values["agent-name"] }),
  })
  const transport = new StdioServerTransport()
  await server.connect(transport)
  await new Promise<void>((done) => {
    process.stdin.once("end", () => done())
    process.once("SIGTERM", () => done())
    process.once("SIGINT", () => done())
  })
  await stopMirror?.()
  await backend.close()
  return EXIT.ok
}
