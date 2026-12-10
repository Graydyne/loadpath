import { type Host, currentOs } from "@loadpath/tools"
import { writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { type Backend, createMcpServer, sessionBackend, wsBackend, wsUrl } from "@loadpath/mcp"
import {
  DEFAULT_SWEEP_LIMIT,
  LOADPATH_VERSION,
  type StudySnapshot,
  cliTokenDir,
  desktopTokenDir,
  envFolderLimits,
  flagFolderLimits,
  mergeFolderLimits,
  readAgentToken,
} from "@loadpath/server"
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio"
import { Result } from "effect"
import { EXIT, defaultAuthor, output, parse, positiveInt, report, usage } from "../cli.ts"
import { lookUpToken, realAgentPortEnv } from "../agent-port.ts"
import { hostedSession } from "../study.ts"
import { APP_START_TIMEOUT_MS, autoBackend, isCi, macLauncher } from "../app-launch.ts"
import { thisInstall } from "../install.ts"
import { mcpSetup } from "./mcp-setup.ts"

const MCP_HELP = `Usage: loadpath mcp [--connect [host:port]] [--headless] [options]
       loadpath mcp setup <client> [--dry-run]

Serve Loadpath to an AI agent over MCP (stdio). Three modes:
  (default)               Auto: drive the running Loadpath app if one answers, so the user
                          watches the agent work. If none does and the app is installed (macOS),
                          open it in the background and drive it once it answers (20 s at most).
                          Headless in CI ($CI set), with no app installed, or when it does not
                          answer in time; stderr says which. The app is the newest running
                          server with a token file, else 127.0.0.1:7878.
                          An app that speaks another protocol version is refused: every
                          tool says both versions and which connector to run instead.
  --connect [host:port]   Always drive the app (by default found as above). If it is not running
                          yet, every tool says how to start it, and the next call connects.
  --headless              Always use a session inside this process (CI, evals).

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
  const dirs = [cliTokenDir(), desktopTokenDir()]
  /**
   * The app to drive and its token. A given address uses the token for its port (its file, else
   * its socket), looked up again at every connection; with none, the newest server whose token
   * file is live, else the app's default port. No token: the error says what listens and the fix.
   */
  const target = async (address: string) => {
    const found = address === "" ? await readAgentToken(dirs) : null
    const url = wsUrl(address === "" ? `127.0.0.1:${found?.port ?? 7878}` : address)
    if (given !== undefined && given !== "")
      return {
        url,
        token: () => Promise.resolve(Result.succeed({ token: given, source: "--token" })),
      }
    const port = Number(new URL(url).port || 80)
    return {
      url,
      token: async () =>
        Result.map(await lookUpToken(port, realAgentPortEnv(dirs)), (lookup) => ({
          token: lookup.token,
          source: lookup.from,
        })),
    }
  }

  const headless = (): Backend => {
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
    return sessionBackend(session, workDir)
  }

  let backend: Backend
  if (values.headless === true) {
    backend = headless()
  } else if (values.connect !== undefined) {
    const bridged = wsBackend(await target(values.connect))
    const connected = await bridged.connect()
    if (Result.isFailure(connected))
      out.note(`loadpath mcp: ${connected.failure.message} Tools will say so until it is fixed.`)
    backend = bridged
  } else {
    // Each attempt looks for the newest token file again: an app opened here writes its own.
    const chosen = await autoBackend({
      attempt: async () => {
        const bridged = wsBackend({ ...(await target("")), connectTimeoutMs: 500 })
        return { backend: bridged, connected: await bridged.connect() }
      },
      ci: isCi(process.env),
      launcher: currentOs().name === "darwin" ? macLauncher(thisInstall(), process.env) : null,
      timeoutMs: APP_START_TIMEOUT_MS,
      pollMs: 250,
    })
    if (chosen.kind === "headless") {
      out.note(`loadpath mcp: working headless: ${chosen.why}.`)
      backend = headless()
    } else {
      if (chosen.opened !== null)
        out.note(
          `loadpath mcp: no Loadpath app was running; opened ${chosen.opened} in the background.`,
        )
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
