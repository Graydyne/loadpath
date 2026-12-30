import { homedir } from "node:os"
import { resolve } from "node:path"
import { UpdateViewSchema } from "@loadpath/contracts"
import { AGENT_PORT } from "@loadpath/contracts/desktop"
import { wsBackend, wsUrl } from "@loadpath/mcp"
import { cliTokenDir, desktopTokenDir } from "@loadpath/server"
import { ProcessLayer, currentOs, errnoCode, resolveTools, runProcess } from "@loadpath/tools"
import { Effect, Option, Result, Schema } from "effect"
import { backupProblem, lookUpToken, realAgentPortEnv } from "../agent-port.ts"
import { thisInstall, toolsLookup } from "../install.ts"
import { EXIT, positiveInt, report, start } from "../cli.ts"
import {
  type Check,
  type DoctorEnv,
  type Health,
  type Probe,
  doctorExit,
  runDoctor,
} from "../doctor-checks.ts"

const DOCTOR_HELP = `Usage: loadpath doctor [--workdir .] [--port ${AGENT_PORT}] [--json | --human]

Check what Loadpath needs on this computer, one line per check with how to fix it: Node, CalculiX
(and whether it has the PaStiX solver), gmsh and the mesher's Python, the study folder, the agent
token files, whether agents can get the token of what listens on --port (default ${AGENT_PORT}, the
desktop app's), the MCP clients \`loadpath mcp setup\` configures, and a running server, which must
speak this command's protocol version. It changes no settings or files. Exit 0 when nothing fails
(warnings allowed), 1 when a check fails.`

const PROBE_SECONDS = 30

/** A tool run with a deadline, through the same process runner the solver uses. */
const probe: Probe = (spec) =>
  Effect.runPromise(
    runProcess(
      { ...spec, env: { OMP_NUM_THREADS: "1" } },
      { after: `${PROBE_SECONDS} seconds`, onTimeout: () => `timed out after ${PROBE_SECONDS} s` },
    ).pipe(
      Effect.map((out) => ({ ran: true as const, ...out })),
      Effect.catch((error) =>
        Effect.succeed({
          ran: false as const,
          reason: typeof error === "string" ? error : error.reason,
        }),
      ),
      Effect.provide(ProcessLayer),
    ),
  )

const isAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM: it runs, as another user.
    return errnoCode(error) === "EPERM"
  }
}

const HealthSchema = Schema.Struct({ update: Schema.optional(UpdateViewSchema) })

const health = async (port: number, token: string): Promise<Health | null> => {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/health`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000),
    })
    if (!response.ok) return null
    // An answer this version cannot read still answers: it just says nothing of an update.
    const body = Option.getOrNull(Schema.decodeUnknownOption(HealthSchema)(await response.json()))
    return { update: body?.update ?? null }
  } catch {
    return null
  }
}

/** Connect as `loadpath mcp` would: the app's `hello`, or why this build refuses it. */
const hello: DoctorEnv["hello"] = async (port, token) => {
  const bridge = wsBackend({
    url: wsUrl(`127.0.0.1:${port}`),
    token: () => Promise.resolve(Result.succeed({ token, source: "its token file" })),
  })
  const said = await bridge.connect()
  await bridge.close()
  return said
}

const line = (check: Check): string =>
  `${check.status.padEnd(4)}  ${check.id.padEnd(18)} ${check.message}${check.status === "pass" ? "" : `\n${" ".repeat(25)}Fix: ${check.fix}`}`

export const doctor = async (argv: readonly string[]): Promise<number> => {
  const started = start(
    argv,
    { workdir: { type: "string" }, port: { type: "string" } },
    "doctor",
    DOCTOR_HELP,
  )
  if (started.done !== null) return started.done
  const { out, values } = started
  const port = positiveInt(values.port, "--port", AGENT_PORT)
  if (Result.isFailure(port)) return report(out, port.failure)
  const home = homedir()
  const os = currentOs()
  const tokenDirs = [cliTokenDir(process.env, home), desktopTokenDir(os, process.env, home)]
  const env: DoctorEnv = {
    nodeVersion: process.versions.node,
    tools: resolveTools(toolsLookup(thisInstall())),
    workDir: resolve(values.workdir ?? process.cwd()),
    machine: { home, platform: os.name, env: process.env },
    os,
    tokenDirs,
    run: probe,
    isAlive,
    health,
    hello,
    agentPort: port.success,
    backupProblem: (p) => backupProblem(p, realAgentPortEnv(tokenDirs)),
    lookUpToken: (p) => lookUpToken(p, realAgentPortEnv(tokenDirs)),
  }
  const checks = await runDoctor(env)
  const code = doctorExit(checks)
  out.result({ ok: code === 0, checks })
  for (const check of checks) out.text(line(check))
  return code === 0 ? EXIT.ok : EXIT.failed
}
