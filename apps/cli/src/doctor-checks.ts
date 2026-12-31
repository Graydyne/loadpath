import { accessSync, constants } from "node:fs"
import { readFile, readdir, rm, writeFile } from "node:fs/promises"
import { delimiter, isAbsolute, join } from "node:path"
import { type AppHello, type LoadpathError, type UpdateView, isRecord } from "@loadpath/contracts"
import { withTempDir } from "@loadpath/temp"
import { formatUpdate } from "@loadpath/text"
import type { Os, Privacy, ToolPaths } from "@loadpath/tools"
import { Result } from "effect"
import type { TokenLookup } from "./agent-port.ts"
import { CLIENTS, CLIENT_INFO, type Launch, type Machine, installedLaunch } from "./mcp-clients.ts"

/*
 * The checks of `loadpath doctor`, over a machine given as values and probes (DoctorEnv), so tests
 * run them against temporary homes with fake tools. A check that is not a pass always carries the
 * fix: the type has no failing check without one.
 */

export type Check =
  | { readonly id: string; readonly status: "pass"; readonly message: string }
  | {
      readonly id: string
      readonly status: "warn" | "fail"
      readonly message: string
      readonly fix: string
    }

/** One run of a tool: what it printed, or why it could not start. */
type ProbeResult =
  | {
      readonly ran: true
      readonly exitCode: number
      readonly stdout: string
      readonly stderr: string
    }
  | { readonly ran: false; readonly reason: string }

export type Probe = (spec: {
  readonly command: string
  readonly args: readonly string[]
  readonly cwd: string
}) => Promise<ProbeResult>

/** A server's GET /health. */
export interface Health {
  readonly update: UpdateView | null
}

export interface DoctorEnv {
  readonly nodeVersion: string
  /** The tools as the session would resolve them (@loadpath/tools). */
  readonly tools: ToolPaths
  readonly workDir: string
  /** Home, platform and environment: where MCP client configs and PATH come from. */
  readonly machine: Machine
  /** How this OS keeps a file private (mode 0600, or a Windows ACL) and says how to fix it. */
  readonly os: Os
  /** Where servers write agent-token-<port>: `loadpath serve`'s and the desktop app's folders. */
  readonly tokenDirs: readonly string[]
  readonly run: Probe
  readonly isAlive: (pid: number) => boolean
  /**
   * What the server on `port` answers to GET /health with this token: null when it does not,
   * else the desktop app's update (null from `loadpath serve`, which has none).
   */
  readonly health: (port: number, token: string) => Promise<Health | null>
  /**
   * What the server on `port` says in `hello` when `loadpath mcp` of this build would drive it,
   * else why not (AppVersionMismatch: it speaks another protocol).
   */
  readonly hello: (port: number, token: string) => Promise<Result.Result<AppHello, LoadpathError>>
  /** The port agents connect to by default (7878, the desktop app's). */
  readonly agentPort: number
  /** The token for 127.0.0.1:`port` as `loadpath mcp` finds it, or what is wrong. */
  readonly lookUpToken: (port: number) => Promise<TokenLookup>
  /** Why the second way to that token, which needs no file, does not work; null when it does. */
  readonly backupProblem: (port: number) => Promise<string | null>
}

const pass = (id: string, message: string): Check => ({ id, status: "pass", message })
const warn = (id: string, message: string, fix: string): Check => ({
  id,
  status: "warn",
  message,
  fix,
})
const fail = (id: string, message: string, fix: string): Check => ({
  id,
  status: "fail",
  message,
  fix,
})

const SETUP = "Run scripts/setup-tools.sh from the Loadpath checkout"

const MIN_NODE = 24

const node = (version: string): Check =>
  Number(version.split(".")[0]) >= MIN_NODE
    ? pass("node", `Node ${version}.`)
    : fail("node", `Node ${version} is too old.`, `Install Node ${MIN_NODE} or newer.`)

/** A one-element deck solved with PaStiX: an unlinked solver makes ccx print *ERROR. */
const PASTIX_DECK = `*NODE, NSET=NALL
1, 0, 0, 0
2, 1, 0, 0
3, 0, 1, 0
4, 0, 0, 1
5, 0.5, 0, 0
6, 0.5, 0.5, 0
7, 0, 0.5, 0
8, 0, 0, 0.5
9, 0.5, 0, 0.5
10, 0, 0.5, 0.5
*ELEMENT, TYPE=C3D10, ELSET=EALL
1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10
*MATERIAL, NAME=M
*ELASTIC
1000, 0.3
*SOLID SECTION, ELSET=EALL, MATERIAL=M
*NSET, NSET=BASE
1, 2, 3, 5, 6, 7
*BOUNDARY
BASE, 1, 3, 0
*STEP
*STATIC, SOLVER=PASTIX
*CLOAD
4, 3, -1
*END STEP
`

const ccx = async (env: DoctorEnv): Promise<Check> => {
  const path = env.tools.ccx
  if (path === null)
    return fail("ccx", "CalculiX (ccx) was not found.", `${SETUP}, or set LOADPATH_CCX to a ccx.`)
  return withTempDir("loadpath-doctor-", async (dir) => {
    await writeFile(join(dir, "probe.inp"), PASTIX_DECK)
    const out = await env.run({ command: path, args: ["-i", "probe"], cwd: dir })
    if (!out.ran)
      return fail("ccx", `${path} does not run: ${out.reason}.`, `${SETUP}, or set LOADPATH_CCX.`)
    return out.exitCode === 0 && !/\*ERROR/.test(out.stdout + out.stderr)
      ? pass("ccx", `${path}, with the PaStiX solver.`)
      : warn(
          "ccx",
          `${path} has SPOOLES but not PaStiX, the faster direct solver. Installers leave PaStiX out until its licence with CalculiX is clarified.`,
          "PaStiX is available when you build from source: scripts/setup-tools.sh --with-pastix (macOS and Linux), then set LOADPATH_CCX=.tools/ccx-pastix/bin/ccx.",
        )
  })
}

const gmsh = (tools: ToolPaths): Check =>
  tools.gmsh === null
    ? warn("gmsh", "The gmsh program was not found.", `${SETUP}, or set LOADPATH_GMSH.`)
    : pass("gmsh", `${tools.gmsh}.`)

const IMPORTS = "import gmsh, numpy; print(gmsh.__version__)"

const python = async (env: DoctorEnv): Promise<Check> => {
  const { python: path, gmshHelpers } = env.tools
  if (path === null)
    return fail("python", "The tools' Python was not found.", `${SETUP}, or set LOADPATH_PYTHON.`)
  if (gmshHelpers === null)
    return fail(
      "python",
      "The mesher's Python helpers were not found.",
      "Set LOADPATH_GMSH_HELPERS to packages/mesher-gmsh/python.",
    )
  const out = await env.run({ command: path, args: ["-c", IMPORTS], cwd: gmshHelpers })
  if (!out.ran) return fail("python", `${path} does not run: ${out.reason}.`, `${SETUP}.`)
  if (out.exitCode !== 0) {
    const reason = out.stderr.trim().split("\n").at(-1) ?? "it exited with an error"
    return fail(
      "python",
      `${path} cannot import the mesher's modules: ${reason}.`,
      `${SETUP}, which installs gmsh and numpy into it.`,
    )
  }
  return pass("python", `${path} imports gmsh ${out.stdout.trim()} and numpy.`)
}

const studyFolder = async (workDir: string): Promise<Check> => {
  const probe = join(workDir, `.loadpath-doctor-${process.pid}`)
  try {
    await writeFile(probe, "")
    await rm(probe, { force: true })
    return pass("study-folder", `${workDir} is writable.`)
  } catch (error) {
    return fail(
      "study-folder",
      `Cannot write in ${workDir}: ${error instanceof Error ? error.message : String(error)}.`,
      "Make it writable, or give another study folder with --workdir.",
    )
  }
}

interface TokenFile {
  readonly path: string
  readonly port: number
  readonly token: string
  readonly pid: number
  readonly privacy: Privacy
}

const TOKEN_FILE = /^agent-token-(\d+)$/

const tokenFiles = async (dirs: readonly string[], os: Os): Promise<TokenFile[]> => {
  const found: TokenFile[] = []
  for (const dir of dirs) {
    const names = await readdir(dir).catch((): string[] => [])
    for (const name of names) {
      const port = TOKEN_FILE.exec(name)?.[1]
      if (port === undefined) continue
      const path = join(dir, name)
      try {
        const text = await readFile(path, "utf8")
        const entry: unknown = JSON.parse(text)
        const token = isRecord(entry) ? entry["token"] : undefined
        const pid = isRecord(entry) ? entry["pid"] : undefined
        found.push({
          path,
          port: Number(port),
          token: typeof token === "string" ? token : "",
          pid: typeof pid === "number" ? pid : 0,
          privacy: os.privacy(path),
        })
      } catch {
        found.push({ path, port: Number(port), token: "", pid: 0, privacy: { private: true } })
      }
    }
  }
  return found
}

const tokenCheck = (file: TokenFile, isAlive: (pid: number) => boolean): Check => {
  const id = `agent-token:${file.port}`
  if (!file.privacy.private)
    return fail(id, `${file.path} is not private: ${file.privacy.detail}.`, file.privacy.fix)
  if (file.pid <= 0 || !isAlive(file.pid))
    return warn(
      id,
      `${file.path} was left by a server that is no longer running.`,
      `Delete ${file.path}; agents would try a server that is gone.`,
    )
  return pass(id, `${file.path} is private and belongs to process ${file.pid}.`)
}

const isExecutable = (path: string): boolean => {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    return false
  }
}

/** The program a launch starts, found as its client would: by path, or on PATH. */
const missingParts = (launch: Launch, machine: Machine): string[] => {
  const dirs = (machine.env["PATH"] ?? "").split(delimiter).filter((d) => d !== "")
  const found = isAbsolute(launch.command)
    ? isExecutable(launch.command)
    : dirs.some((dir) => isExecutable(join(dir, launch.command)))
  const scripts = launch.args.filter((a) => isAbsolute(a) && !isExecutable(a) && !canRead(a))
  return [...(found ? [] : [launch.command]), ...scripts]
}

const canRead = (path: string): boolean => {
  try {
    accessSync(path, constants.R_OK)
    return true
  } catch {
    return false
  }
}

const mcpClients = (machine: Machine): Check[] => {
  const checks: Check[] = []
  for (const client of CLIENTS) {
    const id = `mcp:${client}`
    const { label } = CLIENT_INFO[client]
    const setup = `Run \`loadpath mcp setup ${client}\`.`
    const read = installedLaunch(client, machine)
    if (Result.isFailure(read)) {
      checks.push(fail(id, `${label}: ${read.failure}.`, `Fix the file, then ${setup}`))
      continue
    }
    const launch = read.success
    if (launch === null) continue
    if (launch.args.includes("--headless")) {
      checks.push(
        warn(
          id,
          `${label} starts Loadpath with --headless, so its work never shows in the app.`,
          `${setup} It connects ${label} to the app; --headless is for CI and batch work.`,
        ),
      )
      continue
    }
    const missing = missingParts(launch, machine)
    // On Windows, apps get the user's PATH however they are opened.
    if (
      missing.length === 0 &&
      CLIENT_INFO[client].gui &&
      machine.platform !== "win32" &&
      !isAbsolute(launch.command)
    ) {
      checks.push(
        warn(
          id,
          `${label} starts \`${launch.command}\` by name. That works from a terminal, but an app opened from the Dock or a launcher may not find it, and then has no Loadpath.`,
          `${setup} It writes the command's full path.`,
        ),
      )
      continue
    }
    const shown = [launch.command, ...launch.args].join(" ")
    checks.push(
      missing.length === 0
        ? pass(id, `${label} starts \`${shown}\`.`)
        : fail(
            id,
            `${label} starts \`${shown}\`, but ${missing.join(" and ")} is not there.`,
            setup,
          ),
    )
  }
  return checks.length > 0
    ? checks
    : [
        warn(
          "mcp",
          "No AI assistant is connected to Loadpath. The MCP connection is how an assistant works with a person in the app; the CLI's --headless is for CI and batch work.",
          "Run `loadpath mcp setup <client>` (claude-desktop, claude, cursor, codex or gemini).",
        ),
      ]
}

const server = async (files: readonly TokenFile[], env: DoctorEnv): Promise<Check> => {
  const live = files.filter((f) => f.pid > 0 && env.isAlive(f.pid))
  if (live.length === 0)
    return warn(
      "server",
      "No Loadpath server is running.",
      "Open the desktop app, or run `loadpath serve`.",
    )
  const answering: string[] = []
  const pending: string[] = []
  const refused: LoadpathError[] = []
  for (const file of live) {
    const health = await env.health(file.port, file.token)
    if (health === null) continue
    // The app has downloaded an update it installs when the person restarts or quits.
    if (health.update?.update.state === "ready") pending.push(formatUpdate(health.update))
    const hello = await env.hello(file.port, file.token)
    if (Result.isFailure(hello)) refused.push(hello.failure)
    else
      answering.push(
        `${file.port} (Loadpath ${hello.success.version}, protocol ${hello.success.protocol})`,
      )
  }
  const [first] = refused
  if (first !== undefined)
    return fail("server", [...refused.map((e) => e.message), ...pending].join(" "), first.fix)
  const ports = (list: readonly TokenFile[]) => list.map((f) => f.port).join(", ")
  return answering.length > 0
    ? pass(
        "server",
        [
          `A Loadpath server this command can drive answers on port ${answering.join(", ")}.`,
          ...pending,
        ].join(" "),
      )
    : fail(
        "server",
        `The server on port ${ports(live)} is running but does not answer.`,
        "Quit it and start it again (the desktop app, or `loadpath serve`).",
      )
}

/**
 * The agent port as `loadpath mcp` sees it: something listening there whose token cannot be found
 * fails; a token found only through the socket warns that the file is gone. Nothing when the
 * file has it or nothing listens (the server check speaks then).
 */
const agentPort = (port: number, lookup: TokenLookup, backup: string | null): Check[] => {
  const id = `agent-port:${port}`
  if (Result.isFailure(lookup)) {
    const { _tag, message, fix } = lookup.failure
    return _tag === "AgentTokenMissing" ? [fail(id, message, fix)] : []
  }
  if (lookup.success.via === "file")
    return backup === null
      ? []
      : [
          warn(
            id,
            `Agents get the token of 127.0.0.1:${port} from its file, but the way that needs no file is not open: ${backup}.`,
            "Nothing, while agents connect. To open it again, choose Reconnect Agents in Loadpath (in the app menu, or the agent menu in the title bar).",
          ),
        ]
  return [
    warn(
      id,
      `The agent server on 127.0.0.1:${port} has no token file; agents get its token from ${lookup.success.from}.`,
      "In Loadpath, choose Reconnect Agents (in the app menu, or the agent menu in the title bar); it writes the token file again.",
    ),
  ]
}

/** Every check, in the order a person would fix them. */
export const runDoctor = async (env: DoctorEnv): Promise<readonly Check[]> => {
  const files = await tokenFiles(env.tokenDirs, env.os)
  const live = files.some((f) => f.pid > 0 && env.isAlive(f.pid))
  const port = agentPort(
    env.agentPort,
    await env.lookUpToken(env.agentPort),
    live ? await env.backupProblem(env.agentPort) : null,
  )
  return [
    node(env.nodeVersion),
    await ccx(env),
    gmsh(env.tools),
    await python(env),
    await studyFolder(env.workDir),
    ...files.map((f) => tokenCheck(f, env.isAlive)),
    ...port,
    ...mcpClients(env.machine),
    // A server listening without a token file is not "no server": the agent-port check says so.
    ...(live || port.length === 0 ? [await server(files, env)] : []),
  ]
}

/** Exit 1 when any check fails; warnings alone still exit 0. */
export const doctorExit = (checks: readonly Check[]): 0 | 1 =>
  checks.some((c) => c.status === "fail") ? 1 : 0
