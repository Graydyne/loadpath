import { execFile } from "node:child_process"
import { createServer } from "node:net"
import { join } from "node:path"
import { RPC_PROTOCOL } from "@loadpath/contracts"
import { CLI_DIR, CLI_SCRIPT } from "@loadpath/packaging/cli-launcher"
import { LOADPATH_VERSION } from "@loadpath/server"
import { tempDir } from "@loadpath/temp/testing"
import { currentOs } from "@loadpath/tools"
import { Schema } from "effect"
import { build } from "esbuild"
import { describe, expect, it } from "vitest"
import { CLI_BUNDLE } from "../scripts/bundles.ts"
import { parseLaunch } from "../src/launch.ts"
import { startCore } from "../src/server.ts"

/*
 * The connector an app names to agents of another protocol is the `loadpath` command it ships in
 * Resources/cli. That command must drive its own app: the bundle built beside the app, run as
 * the app runs it, connects to the app's agent server and finds the same version and protocol.
 */

const freePort = async (): Promise<number> => {
  const server = createServer()
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const address = server.address()
  await new Promise<void>((resolve) => server.close(() => resolve()))
  if (address === null || typeof address === "string") throw new Error("no port")
  return address.port
}

const DoctorReply = Schema.fromJsonString(
  Schema.Struct({
    checks: Schema.Array(
      Schema.Struct({ id: Schema.String, status: Schema.String, message: Schema.String }),
    ),
  }),
)

describe("the app's bundled loadpath command", () => {
  it("speaks its app's version and protocol, so the connector the app names always fits", async () => {
    const dir = tempDir("loadpath-connector-")
    const resources = join(dir, "resources")
    const bundle = join(resources, CLI_DIR, CLI_SCRIPT)
    await build({ ...CLI_BUNDLE, outfile: bundle, logLevel: "silent" })

    const launch = parseLaunch({
      env: {},
      argv: ["Loadpath"],
      isPackaged: true,
      appPath: join(resources, "app.asar"),
      resourcesPath: resources,
      documentsPath: dir,
      platform: currentOs().name,
    })
    if (!launch.ok) throw new Error(launch.error)
    const userData = tempDir("loadpath-ud-")
    const port = await freePort()
    const core = await startCore({
      workDir: join(dir, "projects"),
      samplesDir: dir,
      connector: launch.config.connector,
      tools: {},
      allowedOrigins: [],
      agentPort: port,
      tokenDir: userData,
      recoveryDir: join(userData, "recovery"),
      printPdf: () => Promise.reject(new Error("No PDF printing in this test.")),
      paper: "A4",
      onAgentServer: () => undefined,
      log: () => undefined,
    })
    try {
      expect(launch.config.connector).toBe(join(resources, CLI_DIR, "loadpath"))
      // `loadpath doctor` connects as `loadpath mcp` does and reports what the app said. Run
      // without blocking: the app's server answers from this process.
      const ran = await new Promise<{ stdout: string; stderr: string }>((resolve) => {
        execFile(
          process.execPath,
          [bundle, "doctor", "--port", String(port), "--json"],
          {
            cwd: dir,
            timeout: 120_000,
            env: { ...process.env, LOADPATH_USER_DATA: userData, LOADPATH_HOME: join(dir, "home") },
          },
          // doctor exits 1 here (no solver tools); only its server check matters.
          (_error, stdout, stderr) => resolve({ stdout, stderr }),
        )
      })
      const server = Schema.decodeSync(DoctorReply)(ran.stdout).checks.find(
        (c) => c.id === "server",
      )
      expect(server, ran.stderr).toMatchObject({
        status: "pass",
        message: expect.stringContaining(
          `${port} (Loadpath ${LOADPATH_VERSION}, protocol ${RPC_PROTOCOL})`,
        ),
      })
    } finally {
      await core.close()
    }
  }, 300_000)
})
