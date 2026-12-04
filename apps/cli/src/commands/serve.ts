import type { Host } from "@loadpath/tools"
import { join, resolve } from "node:path"
import {
  DEFAULT_SWEEP_LIMIT,
  cliTokenDir,
  newToken,
  removeAgentToken,
  startServer,
  writeAgentToken,
} from "@loadpath/server"
import { loadpathError } from "@loadpath/contracts"
import { Result } from "effect"
import {
  EXIT,
  defaultAuthor,
  output,
  parse,
  positiveInt,
  report,
  toolFailure,
  usage,
} from "../cli.ts"
import { hostedSession } from "../study.ts"

export const SERVE_HELP = `Usage: loadpath serve [--port 7878] [--workdir .] [--allow <dir>]... [--sweep-limit ${DEFAULT_SWEEP_LIMIT}]

Serve one Loadpath session to the web app and to \`loadpath mcp\`: WebSocket JSON-RPC at
ws://127.0.0.1:<port>/ and binary blobs over HTTP, on this computer only. Every client must send
the token made for this launch; it is written to ~/.loadpath/agent-token-<port> (or under
$LOADPATH_HOME), readable only by you, where \`loadpath mcp\` finds it. Relative paths
in commands resolve against --workdir. --sweep-limit caps how many runs one study.sweep may
start. Agents may write files only in --workdir and each --allow folder (they may read any file).
Unsaved changes are copied to ~/.loadpath/recovery; the app offers to restore them next time.
Stop with Ctrl-C.`

export const serve = async (argv: readonly string[], host: Host): Promise<number> => {
  const args = parse(
    argv,
    {
      port: { type: "string" },
      workdir: { type: "string" },
      allow: { type: "string", multiple: true },
      "sweep-limit": { type: "string" },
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
  const workDir = resolve(values.workdir ?? process.cwd())
  const token = newToken()
  const tokenDir = cliTokenDir()
  const session = hostedSession(host, defaultAuthor(undefined), {
    workDir,
    sweepLimit: sweepLimit.success,
    allowedRoots: (values.allow ?? []).map((dir) => resolve(dir)),
    recoveryDir: join(tokenDir, "recovery"),
  })
  let server: Awaited<ReturnType<typeof startServer>>
  try {
    server = await startServer({ session, port, token })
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
  let tokenFile: string
  try {
    tokenFile = await writeAgentToken(tokenDir, { port: server.port, token })
  } catch (error) {
    await server.close()
    return report(
      out,
      toolFailure(
        loadpathError(
          "WriteFailed",
          `Could not write the token file in ${tokenDir}: ${error instanceof Error ? error.message : String(error)}.`,
          "Make the folder writable, or point LOADPATH_HOME at one that is.",
        ),
      ),
    )
  }
  out.note(
    `loadpath serve: ${server.url} (study folder ${workDir}). Agents connect with \`loadpath mcp --connect 127.0.0.1:${server.port}\`, which reads the token from ${tokenFile}. The web app connects with ?server=${encodeURIComponent(server.url)}&token=<the token in that file>.`,
  )
  await host.stopped
  // Unsaved changes stay in the recovery folder; the app offers them when it next connects.
  await session.recovery.flush()
  await removeAgentToken(tokenDir, server.port, token)
  await server.close()
  return EXIT.ok
}
