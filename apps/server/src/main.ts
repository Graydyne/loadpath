#!/usr/bin/env -S node --import tsx
import { parseArgs } from "node:util"
import { DEFAULT_SWEEP_LIMIT, createSession } from "./session.ts"
import { startServer } from "./server.ts"

const USAGE = `Usage: loadpath-server [--port 7878] [--workdir .] [--host 127.0.0.1] [--token <secret>] [--sweep-limit ${DEFAULT_SWEEP_LIMIT}]

Serves one Loadpath session over WebSocket JSON-RPC (ws://host:port/) and HTTP blobs
(GET /blob/:id), on loopback only. The token can also come from LOADPATH_TOKEN.`

const { values } = parseArgs({
  options: {
    port: { type: "string", default: "7878" },
    workdir: { type: "string", default: process.cwd() },
    host: { type: "string", default: "127.0.0.1" },
    token: { type: "string" },
    "sweep-limit": { type: "string", default: String(DEFAULT_SWEEP_LIMIT) },
    help: { type: "boolean", default: false },
  },
})

if (values.help) {
  console.warn(USAGE)
  process.exit(0)
}

const port = Number(values.port)
const sweepLimit = Number(values["sweep-limit"])
if (
  !Number.isInteger(port) ||
  port < 0 ||
  port > 65535 ||
  !Number.isInteger(sweepLimit) ||
  sweepLimit < 1
) {
  console.error(`Invalid --port or --sweep-limit.\n\n${USAGE}`)
  process.exit(2)
}

const token = values.token ?? process.env["LOADPATH_TOKEN"]
const session = createSession({ workDir: values.workdir, sweepLimit })
const server = await startServer({
  session,
  port,
  host: values.host,
  ...(token === undefined || token === "" ? {} : { token }),
})
console.warn(
  `Loadpath server: ${server.url} (blobs at http://${server.url.slice(5)}blob/:id), study folder ${values.workdir}`,
)

const shutdown = () => {
  void server.close().then(() => process.exit(0))
}
process.on("SIGINT", shutdown)
process.on("SIGTERM", shutdown)
