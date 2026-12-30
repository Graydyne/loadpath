import type { Host } from "@loadpath/tools"
import { writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { type AppWatch, type Backend, createMcpServer, sessionBackend } from "@loadpath/mcp"
import {
  DEFAULT_SWEEP_LIMIT,
  LOADPATH_VERSION,
  type StudySnapshot,
  envFolderLimits,
  flagFolderLimits,
  mergeFolderLimits,
} from "@loadpath/server"
import type { Headless } from "@loadpath/text"
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio"
import { Result } from "effect"
import { EXIT, defaultAuthor, output, parse, positiveInt, report, usage } from "../cli.ts"
import { appOrHeadless, bridgeTo, watchForApp } from "../app-bridge.ts"
import { hostedSession } from "../study.ts"
import { keptHeadless } from "../app-launch.ts"
import { mcpSetup } from "./mcp-setup.ts"

const MCP_HELP = `Usage: loadpath mcp [--connect [host:port]] [--headless] [options]
       loadpath mcp setup <client> [--dry-run]

Serve Loadpath to an AI agent over MCP (stdio). Three modes:
  (default)               Auto: drive the running Loadpath app if one answers, so the user
                          watches the agent work. If none does and the app is installed, open
                          it (in the background on macOS) and drive it once it answers (20 s at
                          most).
                          Headless in CI ($CI set), with no app installed, or when it does not
                          answer in time; the agent is told which, and tells the user. When the
                          app opens later, the session moves there, or says how to. The app is the newest running
                          server with a token file, else 127.0.0.1:7878.
                          An app that speaks another protocol version is refused: every
                          tool says both versions and which connector to run instead.
  --connect [host:port]   Always drive the app (by default found as above). If it is not running
                          yet, every tool says how to start it, and the next call connects.
  --headless              Always use a session inside this process, which nobody sees in the app:
                          for CI and batch work only. LOADPATH_HEADLESS=1 does the same.

Options:
  --workdir <dir>         Study folder for relative paths, headless only (default: current folder)
  --allow <dir>           Another folder the agent may write files in, headless only (repeatable;
                          by default only the study folder)
  --read-root <dir>       The only folders the agent may read files in, headless only (repeatable;
                          by default any folder)
  --write-root <dir>      The only folders the agent may write files in, headless only (repeatable;
                          replaces the study folder and --allow)
                          $LOADPATH_AGENT_READ and $LOADPATH_AGENT_WRITE win over both. Bridged to
                          the app, its own limits apply: Settings, or those variables at its launch
  --token <secret>        Token of the app's server (or LOADPATH_TOKEN). By default it is read,
                          for the port connected to, from the agent-token-<port> file that
                          \`loadpath serve\` and the desktop app write (readable only by you),
                          else asked of the server's socket beside it (ipc/<port>.sock)
  --wait <seconds>        How long study_run, study_sweep and results_summary wait before
                          answering "still running" (default 50; keep it under the client's
                          tool timeout)
  --sweep-limit <n>       Largest study.sweep, headless only (default ${DEFAULT_SWEEP_LIMIT})
  --agent-name <name>     Author name for the agent's changes (default: the MCP client's name)
  --snapshot-out <file>   Keep a JSON snapshot of the study in this file after every change (evals)
  -h, --help              Show this help

Register this server with an agent (idempotent; --dry-run shows the change first):
  loadpath mcp setup <claude-desktop|claude|cursor|codex|gemini>`

/** `--connect` may be given without a value, meaning "find the app"; mark that before parsing. */
const withConnectDefault = (argv: readonly string[]): string[] =>
  argv.flatMap((arg, i) => {
    if (arg !== "--connect") return [arg]
    const next = argv[i + 1]
    return next === undefined || next.startsWith("-") ? [arg, ""] : [arg]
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
    if (Result.isSuccess(snap))
      writeFileSync(file, `${JSON.stringify(trimmed(snap.success), null, 2)}\n`)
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

export const mcp = async (argv: readonly string[], host: Host): Promise<number> => {
  if (argv[0] === "setup") return mcpSetup(argv.slice(1))
  const args = parse(
    withConnectDefault(argv),
    {
      connect: { type: "string" },
      headless: { type: "boolean", default: false },
      workdir: { type: "string" },
      allow: { type: "string", multiple: true },
      "read-root": { type: "string", multiple: true },
      "write-root": { type: "string", multiple: true },
      token: { type: "string" },
      wait: { type: "string" },
      "sweep-limit": { type: "string" },
      "agent-name": { type: "string" },
      "snapshot-out": { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
    "mcp",
  )
  // stdout carries the MCP protocol: errors go to stderr as text.
  const out = output("human")
  if (Result.isFailure(args)) return report(out, args.failure)
  const { values } = args.success
  if (values.help === true) {
    process.stdout.write(`${MCP_HELP}\n`)
    return EXIT.ok
  }
  if (values.headless === true && values.connect !== undefined) {
    return report(
      out,
      usage(
        "--headless and --connect contradict each other.",
        "Give one of them, or neither for auto mode.",
      ),
    )
  }
  const wait = positiveInt(values.wait, "--wait", 50)
  if (Result.isFailure(wait)) return report(out, wait.failure)
  const sweepLimit = positiveInt(values["sweep-limit"], "--sweep-limit", DEFAULT_SWEEP_LIMIT)
  if (Result.isFailure(sweepLimit)) return report(out, sweepLimit.failure)
  const given = values.token ?? process.env["LOADPATH_TOKEN"]

  const headless = (why: Headless): Backend => {
    const workDir = resolve(values.workdir ?? process.cwd())
    const session = hostedSession(host, defaultAuthor(undefined), {
      workDir,
      sweepLimit: sweepLimit.success,
      allowedRoots: (values.allow ?? []).map((dir) => resolve(dir)),
      agentFolders: mergeFolderLimits(
        envFolderLimits(),
        flagFolderLimits({ read: values["read-root"], write: values["write-root"] }),
      ),
    })
    return sessionBackend(session, workDir, why)
  }

  // LOADPATH_HEADLESS counts in auto mode only: --connect names the app outright.
  const kept = keptHeadless(values.headless === true, process.env)
  let backend: Backend
  let app: AppWatch | null = null
  if (kept !== null && values.connect === undefined) {
    backend = headless(kept)
  } else if (values.connect !== undefined) {
    const bridged = await bridgeTo({ address: values.connect, token: given })
    const connected = await bridged.connect()
    if (Result.isFailure(connected))
      out.note(`loadpath mcp: ${connected.failure.message} Tools will say so until it is fixed.`)
    backend = bridged
  } else {
    const chosen = await appOrHeadless(given)
    if (chosen.kind === "headless") {
      out.note(`loadpath mcp: working without the Loadpath app: ${chosen.why}.`)
      backend = headless(chosen)
      // An app may open later. In CI none is wanted; --snapshot-out follows one session.
      if (chosen.reason !== "ci" && values["snapshot-out"] === undefined) app = watchForApp(given)
    } else {
      if (chosen.opened !== null)
        out.note(`loadpath mcp: no Loadpath app was running; opened ${chosen.opened}.`)
      // An app of another version is still the app the user watches: every tool says how to match.
      if (chosen.refused !== null)
        out.note(`loadpath mcp: ${chosen.refused.message} ${chosen.refused.fix}`)
      backend = chosen.backend
    }
  }
  out.note(`loadpath mcp: ${backend.describe()}`)

  const stopMirror =
    values["snapshot-out"] === undefined ? null : mirror(backend, resolve(values["snapshot-out"]))
  const server = createMcpServer({
    backend,
    ...(app === null ? {} : { app }),
    waitMs: wait.success * 1000,
    version: LOADPATH_VERSION,
    ...(values["agent-name"] === undefined ? {} : { agentName: values["agent-name"] }),
  })
  const transport = new StdioServerTransport()
  await server.connect(transport)
  // The client closing stdin ends the server like a signal: a headless run is cancelled first.
  host.stopWhenStdinCloses()
  await host.stopped
  await stopMirror?.()
  await backend.close()
  return EXIT.ok
}
