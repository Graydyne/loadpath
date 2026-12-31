import type { Host } from "@loadpath/tools"
import { delimiter, join, resolve } from "node:path"
import {
  DEFAULT_SWEEP_LIMIT,
  cliTokenDir,
  envFolderLimits,
  flagFolderLimits,
  mergeFolderLimits,
  newToken,
  publishAgentToken,
  startServer,
} from "@loadpath/server"
import { loadpathError } from "@loadpath/contracts"
import { Result } from "effect"
import {
  EXIT,
  scriptAuthor,
  output,
  parse,
  positiveInt,
  report,
  toolFailure,
  usage,
} from "../cli.ts"
import { selfCommandLine, thisInstall } from "../install.ts"
import { hostedWorkspace } from "../study.ts"

const SERVE_HELP = `Usage: loadpath serve [--port 7878] [--workdir .] [--allow <dir>]... [--read-root <dir>]... [--write-root <dir>]... [--sweep-limit ${DEFAULT_SWEEP_LIMIT}] [--web <url>] [--projects]

Serve Loadpath study tabs to the web app and to \`loadpath mcp\`: WebSocket JSON-RPC at
ws://127.0.0.1:<port>/ and binary blobs over HTTP, on this computer only. Every client must send
the token made for this launch; it is written to ~/.loadpath/agent-token-<port> (or under
$LOADPATH_HOME), readable only by you, where \`loadpath mcp\` finds it. Relative paths
in commands resolve against --workdir. --sweep-limit caps how many runs one study.sweep may
start. Agents may write files only in --workdir and each --allow folder (they may read any file).
--read-root and --write-root (repeatable) limit agents to those folders instead: the only folders
they may read in, and the only ones they may write in. $LOADPATH_AGENT_READ and
$LOADPATH_AGENT_WRITE (folders separated by "${delimiter}") win over both flags. Links and ".." are
resolved first, and no agent may read or write Loadpath's own settings and token folders.
Unsaved changes are copied to ~/.loadpath/recovery; the app offers to restore them next time.
--projects keeps every study as a project in --workdir, as the desktop app does: saved after every
change, listed by project.list, deleted to the Trash.
--web <url> is for working on Loadpath from its source: it prints a link that opens the web app at
<url> as the person using it (e.g. --web http://127.0.0.1:5178 for \`bun run dev:web\`). The link
holds a token of its own, written to no file: whoever has it acts as you. Stop with Ctrl-C.`

/**
 * The web app's address with its server and token in the query, as the app reads them.
 * The one place that builds it, so the token is always the bare token, never the token file.
 */
export const webAppLink = (web: URL, serverUrl: string, token: string): string => {
  const link = new URL(web)
  link.searchParams.set("server", serverUrl)
  link.searchParams.set("token", token)
  return link.toString()
}

export const serve = async (argv: readonly string[], host: Host): Promise<number> => {
  const args = parse(
    argv,
    {
      port: { type: "string" },
      workdir: { type: "string" },
      allow: { type: "string", multiple: true },
      "read-root": { type: "string", multiple: true },
      "write-root": { type: "string", multiple: true },
      "sweep-limit": { type: "string" },
      web: { type: "string" },
      projects: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
    "serve",
  )
  // serve prints no JSON document: progress and errors go to stderr as text.
  const out = output("human")
  if (Result.isFailure(args)) return report(out, args.failure)
  const { values } = args.success
  if (values.help === true) {
    process.stdout.write(`${SERVE_HELP}\n`)
    return EXIT.ok
  }
  const port = values.port === undefined ? 7878 : Number(values.port)
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    return report(
      out,
      usage(`--port must be 0..65535, got "${values.port}".`, "Example: --port 7878"),
    )
  }
  const sweepLimit = positiveInt(values["sweep-limit"], "--sweep-limit", DEFAULT_SWEEP_LIMIT)
  if (Result.isFailure(sweepLimit)) return report(out, sweepLimit.failure)
  const web = values.web === undefined ? undefined : URL.parse(values.web)
  if (web === null || (web !== undefined && !/^https?:$/.test(web.protocol))) {
    return report(
      out,
      usage(
        `--web must be an http(s) address, got "${values.web}".`,
        "Example: --web http://127.0.0.1:5178",
      ),
    )
  }
  // Only a source checkout has a web app to open. The installed command never makes a person's token.
  const install = thisInstall()
  if (web !== undefined && install.kind !== "source")
    return report(
      out,
      usage(
        "--web is for working on Loadpath from its source.",
        "Open the Loadpath app instead. For agents, start `loadpath serve` without --web.",
      ),
    )
  const workDir = resolve(values.workdir ?? process.cwd())
  const token = newToken()
  const tokenDir = cliTokenDir()
  const workspace = hostedWorkspace(host, scriptAuthor(), {
    workDir,
    sweepLimit: sweepLimit.success,
    allowedRoots: (values.allow ?? []).map((dir) => resolve(dir)),
    agentFolders: mergeFolderLimits(
      envFolderLimits(),
      flagFolderLimits({ read: values["read-root"], write: values["write-root"] }),
    ),
    recoveryDir: join(tokenDir, "recovery"),
    ...(values.projects === true ? { projects: {} } : {}),
  })
  const connector = selfCommandLine(install)
  let server: Awaited<ReturnType<typeof startServer>>
  try {
    server = await startServer({ workspace, port, token, connector, actsAs: "agent" })
  } catch (error) {
    return report(
      out,
      toolFailure(
        loadpathError(
          "PortInUse",
          `Could not listen on port ${port}: ${error instanceof Error ? error.message : String(error)}.`,
          "Another Loadpath (or another program) may be using it. Stop it, or pick another port with --port.",
        ),
      ),
    )
  }
  // The token stays in its file (written again if it goes) and at the socket beside it while this
  // serves; any trouble keeping it is said on stderr.
  const published = await publishAgentToken({
    dir: tokenDir,
    port: server.port,
    token,
    onProblem: (problem) =>
      out.note(
        `loadpath serve: ${problem?.message ?? "the agent token is back where agents look."}`,
      ),
    onRepair: (what) => out.note(`loadpath serve: ${what}`),
  })
  const problem = published.problem()
  if (problem?.lockedOut === true) {
    await published.close()
    await server.close()
    return report(
      out,
      toolFailure(
        loadpathError(
          "WriteFailed",
          problem.message,
          "Make the folder writable, or point LOADPATH_HOME at one that is.",
        ),
      ),
    )
  }
  // The browser's own server, as the desktop app's window has: its token is only in the link.
  const windowToken = newToken()
  const browser =
    web === undefined
      ? null
      : {
          web,
          server: await startServer({
            workspace,
            port: 0,
            token: windowToken,
            connector,
            actsAs: "person",
          }),
        }
  const tokenFile = published.file
  out.note(
    `loadpath serve: ${server.url} (study folder ${workDir}). Agents connect with \`loadpath mcp --connect 127.0.0.1:${server.port}\`, which reads the token from ${tokenFile}. ${
      browser === null
        ? install.kind === "source"
          ? " For the web app, start with --web <its address> to get a link that connects."
          : ""
        : ` Open the web app: ${webAppLink(browser.web, browser.server.url, windowToken)}`
    }`,
  )
  await host.stopped
  // Unsaved changes stay in the recovery folder; the app offers them when it next connects.
  await Promise.all(workspace.sessions().map((s) => s.recovery.flush()))
  await published.close()
  await browser?.server.close()
  await server.close()
  return EXIT.ok
}
