import { mkdirSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Result } from "effect"
import {
  CLIENT_INFO,
  type Client,
  type Machine,
  SERVER_NAME,
  installedLaunch,
  isRecord,
  readIfExists,
} from "./mcp-clients.ts"

/*
 * An agent that works through the CLI because its client has no Loadpath connection is told once
 * a day how the user can give it one. Reads the client's config; writes only its own marker.
 */

/** What each terminal client sets for the commands it runs. */
const RUN_BY: readonly (readonly [Client, readonly string[]])[] = [
  ["claude", ["CLAUDECODE"]],
  ["cursor", ["CURSOR_AGENT"]],
  ["codex", ["CODEX_THREAD_ID", "CODEX_SANDBOX", "CODEX_SANDBOX_NETWORK_DISABLED"]],
  ["gemini", ["GEMINI_CLI"]],
]

/** The agent client running this command, if one is. */
export const runningClient = (env: Machine["env"]): Client | null =>
  RUN_BY.find(([, names]) => names.some((name) => (env[name] ?? "") !== ""))?.[0] ?? null

const recordIn = (path: string): Readonly<Record<string, unknown>> => {
  try {
    const parsed: unknown = JSON.parse(readIfExists(path) ?? "{}")
    return isRecord(parsed) ? parsed : {}
  } catch {
    return {}
  }
}
const field = (record: unknown, key: string): unknown =>
  isRecord(record) ? record[key] : undefined
const hasServer = (config: unknown): boolean =>
  field(field(config, "mcpServers"), SERVER_NAME) !== undefined

/** Claude Code also takes servers per project, from .mcp.json and from a plugin. */
const claudeHasIt = (machine: Machine, cwd: string): boolean => {
  const settings = join(machine.env["CLAUDE_CONFIG_DIR"] ?? join(machine.home, ".claude"))
  const plugins = field(recordIn(join(settings, "settings.json")), "enabledPlugins")
  const projects = field(recordIn(CLIENT_INFO.claude.path(machine)), "projects")
  return (
    hasServer(recordIn(join(cwd, ".mcp.json"))) ||
    hasServer(field(projects, cwd)) ||
    (isRecord(plugins) &&
      Object.entries(plugins).some(([name, on]) => on === true && name.startsWith("loadpath@")))
  )
}

/** Whether the client starts Loadpath's MCP server; a config that cannot be read counts as yes. */
const isConnected = (client: Client, machine: Machine, cwd: string): boolean => {
  const launch = installedLaunch(client, machine)
  return (
    Result.isFailure(launch) ||
    launch.success !== null ||
    (client === "claude" && claudeHasIt(machine, cwd))
  )
}

const DAY_MS = 24 * 60 * 60 * 1000

/** Mark the hint as given; false when it was given in the last day, or cannot be marked. */
const firstToday = (dir: string, client: Client): boolean => {
  const marker = join(dir, `connect-hint-${client}`)
  try {
    const last = statSync(marker, { throwIfNoEntry: false })
    if (last !== undefined && Date.now() - last.mtimeMs < DAY_MS) return false
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    writeFileSync(marker, "")
    return true
  } catch {
    return false
  }
}

/** The hint for the agent running this command, when there is one to give. */
export const connectHint = (options: {
  readonly machine: Machine
  readonly cwd: string
  /** Loadpath's own folder (cliTokenDir), where the marker goes. */
  readonly dir: string
}): string | null => {
  const { machine, cwd, dir } = options
  const client = runningClient(machine.env)
  if (client === null || isConnected(client, machine, cwd) || !firstToday(dir, client)) return null
  const { label } = CLIENT_INFO[client]
  return `${label} has no Loadpath connection yet. To work with a person in the app, ask them to run \`loadpath mcp setup ${client}\`; it gives you Loadpath's own tools, and them a live view.`
}
