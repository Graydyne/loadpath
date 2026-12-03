import { resolve } from "node:path"
import { DEFAULT_SWEEP_LIMIT, createSession, startServer } from "@loadpath/server"
import { Result } from "effect"
import { EXIT, cliError, output, parse, positiveInt, report } from "../cli.ts"

export const SERVE_HELP = `Usage: loadpath serve [--port 7878] [--workdir .] [--token <secret>] [--sweep-limit ${DEFAULT_SWEEP_LIMIT}]

Serve one Loadpath session to the web app and to \`loadpath mcp --connect\`: WebSocket JSON-RPC at
ws://127.0.0.1:<port>/ and binary blobs over HTTP, on this computer only. Relative paths in
commands resolve against --workdir. The token can also come from LOADPATH_TOKEN; when set,
every client must send it. --sweep-limit caps how many runs one study.sweep may start.
Stop with Ctrl-C.`

export const serve = async (argv: readonly string[]): Promise<number> => {
  const args = parse(
    argv,
    {
      port: { type: "string" },
      workdir: { type: "string" },
      token: { type: "string" },
      "sweep-limit": { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
    "serve",
  )
  const out = output(false)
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
      cliError("usage", `--port must be 0..65535, got "${values.port}".`, "Example: --port 7878"),
    )
  }
  const sweepLimit = positiveInt(values["sweep-limit"], "--sweep-limit", DEFAULT_SWEEP_LIMIT)
  if (Result.isFailure(sweepLimit)) return report(out, sweepLimit.failure)
  const workDir = resolve(values.workdir ?? process.cwd())
  const token = values.token ?? process.env["LOADPATH_TOKEN"]
  const session = createSession({ workDir, sweepLimit: sweepLimit.success })
  let server: Awaited<ReturnType<typeof startServer>>
  try {
    server = await startServer({
      session,
      port,
      ...(token === undefined || token === "" ? {} : { token }),
    })
  } catch (error) {
    return report(
      out,
      cliError(
        "failed",
        `Could not listen on port ${port}: ${error instanceof Error ? error.message : String(error)}.`,
        "Another Loadpath (or another program) may be using it. Stop it, or pick another port with --port.",
        "after-fix",
      ),
    )
  }
  out.note(
    `loadpath serve: ${server.url} (study folder ${workDir}). Agents connect with \`loadpath mcp --connect 127.0.0.1:${server.port}\`.`,
  )
  await new Promise<void>((done) => {
    const stop = () => {
      void server.close().then(done)
    }
    process.once("SIGINT", stop)
    process.once("SIGTERM", stop)
  })
  return EXIT.ok
}
