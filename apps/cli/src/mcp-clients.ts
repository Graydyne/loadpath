import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { dirname, join } from "node:path"
import { Result } from "effect"
import { loadpathError } from "@loadpath/contracts"
import { errnoCode } from "@loadpath/tools"
import { type Failure, toolFailure } from "./cli.ts"
import type { SelfCommand } from "./install.ts"

/*
 * Where each MCP client keeps its user-level server list, and the one edit `loadpath mcp setup`
 * makes there: an entry named "loadpath" that starts the local server. Planning is pure (a file
 * reader goes in, the new file text comes out), so the command can print a dry run, and tests run
 * against temporary folders. Other servers and other keys of the entry are kept; running it again
 * changes nothing.
 */

export const SERVER_NAME = "loadpath"

export const CLIENTS = ["claude", "claude-desktop", "cursor", "codex", "gemini"] as const
export type Client = (typeof CLIENTS)[number]

export const isClient = (s: string): s is Client => (CLIENTS as readonly string[]).includes(s)

/** How the client starts the server: a program and its arguments, never through a shell. */
export interface Launch {
  readonly command: string
  readonly args: readonly string[]
}

/** The machine as setup sees it; tests pass a temporary home. */
export interface Machine {
  readonly home: string
  readonly platform: NodeJS.Platform
  readonly env: Readonly<Record<string, string | undefined>>
}

interface ClientInfo {
  readonly label: string
  /** Started from the Dock or Start menu: no login-shell PATH, so give absolute paths. */
  readonly gui: boolean
  readonly path: (m: Machine) => string
  readonly format: "json" | "toml"
  /** JSON clients: the shape of one server entry. */
  readonly entry?: (launch: Launch) => Readonly<Record<string, unknown>>
  readonly restart: string
}

const plain = (launch: Launch) => ({ command: launch.command, args: [...launch.args] })

const appData = (m: Machine): string => {
  if (m.platform === "darwin") return join(m.home, "Library", "Application Support")
  if (m.platform === "win32") return m.env["APPDATA"] ?? join(m.home, "AppData", "Roaming")
  return m.env["XDG_CONFIG_HOME"] ?? join(m.home, ".config")
}

export const CLIENT_INFO: Readonly<Record<Client, ClientInfo>> = {
  claude: {
    label: "Claude Code",
    gui: false,
    // User scope: the top-level mcpServers of ~/.claude.json (or of $CLAUDE_CONFIG_DIR/.claude.json).
    path: (m) => join(m.env["CLAUDE_CONFIG_DIR"] ?? m.home, ".claude.json"),
    format: "json",
    entry: (launch) => ({ type: "stdio", ...plain(launch) }),
    restart: "Start a new Claude Code session (or run /mcp) to connect.",
  },
  "claude-desktop": {
    label: "Claude Desktop",
    gui: true,
    path: (m) => join(appData(m), "Claude", "claude_desktop_config.json"),
    format: "json",
    entry: plain,
    restart: "Quit and reopen Claude Desktop to connect.",
  },
  cursor: {
    label: "Cursor",
    gui: true,
    path: (m) => join(m.home, ".cursor", "mcp.json"),
    format: "json",
    entry: plain,
    restart: "Reload Cursor's MCP servers (Settings > MCP) or restart Cursor to connect.",
  },
  codex: {
    label: "Codex",
    gui: false,
    path: (m) => join(m.env["CODEX_HOME"] ?? join(m.home, ".codex"), "config.toml"),
    format: "toml",
    restart: "Start a new Codex session to connect.",
  },
  gemini: {
    label: "Gemini CLI",
    gui: false,
    path: (m) => join(m.home, ".gemini", "settings.json"),
    format: "json",
    entry: plain,
    restart: "Start a new Gemini CLI session to connect.",
  },
}

/**
 * The launch for one client. Terminal clients run `loadpath mcp` when `loadpath` is on PATH;
 * GUI clients, and any client when it is not, get the command that started this CLI by absolute
 * path: the app's `loadpath` link or launcher (valid across app updates), or Node and the
 * checkout's script.
 */
export const launchFor = (client: Client, onPath: boolean, self: SelfCommand): Launch =>
  onPath && !CLIENT_INFO[client].gui
    ? { command: "loadpath", args: ["mcp"] }
    : { command: self.command, args: [...self.args, "mcp"] }

type Action = "create" | "add" | "update" | "unchanged"

export interface Plan {
  readonly client: Client
  readonly label: string
  readonly path: string
  readonly action: Action
  readonly launch: Launch
  /** The whole file after the change (equal to the current text when unchanged). */
  readonly text: string
  /** The server entry as it will read in the file, for printing. */
  readonly entry: string
  readonly restart: string
}

type Read = (path: string) => string | null

const readIfExists: Read = (path) => {
  try {
    return readFileSync(path, "utf8")
  } catch (error) {
    if (errnoCode(error) === "ENOENT") return null
    throw error
  }
}

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v)

const refuse = (path: string, problem: string): Failure =>
  toolFailure(
    loadpathError(
      "ClientConfigUnreadable",
      `${path} ${problem}; nothing was changed.`,
      "Fix or move the file aside, then run the setup again. `--dry-run` shows the entry to add by hand.",
    ),
  )

const sameEntry = (a: Readonly<Record<string, unknown>>, b: Readonly<Record<string, unknown>>) =>
  Object.keys(b).every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]))

const planJson = (
  info: ClientInfo,
  path: string,
  current: string | null,
  launch: Launch,
): Result.Result<Omit<Plan, "client" | "label" | "path" | "launch" | "restart">, Failure> => {
  const wanted = info.entry?.(launch) ?? plain(launch)
  let doc: Readonly<Record<string, unknown>> = {}
  if (current !== null && current.trim() !== "") {
    let parsed: unknown
    try {
      parsed = JSON.parse(current)
    } catch (error) {
      return Result.fail(
        refuse(
          path,
          `is not valid JSON (${error instanceof Error ? error.message : "parse error"})`,
        ),
      )
    }
    if (!isRecord(parsed)) return Result.fail(refuse(path, "is not a JSON object"))
    doc = parsed
  }
  const servers = doc["mcpServers"] ?? {}
  if (!isRecord(servers))
    return Result.fail(refuse(path, 'has an "mcpServers" that is not an object'))
  const existing = servers[SERVER_NAME]
  const entry = isRecord(existing) ? { ...existing, ...wanted } : wanted
  const shown = JSON.stringify({ [SERVER_NAME]: entry }, null, 2)
  if (isRecord(existing) && sameEntry(existing, wanted)) {
    return Result.succeed({ action: "unchanged", text: current ?? "", entry: shown })
  }
  const text = `${JSON.stringify({ ...doc, mcpServers: { ...servers, [SERVER_NAME]: entry } }, null, 2)}\n`
  const action: Action = current === null ? "create" : existing === undefined ? "add" : "update"
  return Result.succeed({ action, text, entry: shown })
}

// TOML: only the [mcp_servers.loadpath] table is touched, line by line, so comments and every
// other table survive byte for byte. Keys other than command and args (env, cwd) are kept.

const TABLE_RE = new RegExp(
  `^\\s*\\[\\s*mcp_servers\\s*\\.\\s*"?${SERVER_NAME}"?\\s*\\]\\s*(#.*)?$`,
)
const ANY_TABLE_RE = /^\s*\[/
const tomlString = (s: string) => JSON.stringify(s)
const keyOf = (line: string) => /^\s*([A-Za-z0-9_-]+)\s*=/.exec(line)?.[1]

const planToml = (
  current: string | null,
  launch: Launch,
): Omit<Plan, "client" | "label" | "path" | "launch" | "restart"> => {
  const wantedLines = {
    command: `command = ${tomlString(launch.command)}`,
    args: `args = [${launch.args.map(tomlString).join(", ")}]`,
  }
  const header = `[mcp_servers.${SERVER_NAME}]`
  const fresh = [header, wantedLines.command, wantedLines.args]
  const shown = fresh.join("\n")
  if (current === null) return { action: "create", text: `${fresh.join("\n")}\n`, entry: shown }
  const lines = current.split("\n")
  const start = lines.findIndex((l) => TABLE_RE.test(l))
  if (start < 0) {
    const body = current.replace(/\n*$/, "")
    return {
      action: "add",
      text: `${body}${body === "" ? "" : "\n\n"}${fresh.join("\n")}\n`,
      entry: shown,
    }
  }
  const after = lines.findIndex((l, i) => i > start && ANY_TABLE_RE.test(l))
  const end = after < 0 ? lines.length : after
  const body = lines.slice(start + 1, end)
  const kept = body.filter((l) => {
    const key = keyOf(l)
    return key !== "command" && key !== "args"
  })
  const has = (key: "command" | "args") =>
    body.some((l) => keyOf(l) === key && l.trim() === wantedLines[key])
  if (has("command") && has("args")) {
    return {
      action: "unchanged",
      text: current,
      entry: [lines[start], ...body].join("\n").trimEnd(),
    }
  }
  const table = [lines[start] ?? header, wantedLines.command, wantedLines.args, ...kept]
  const text = [...lines.slice(0, start), ...table, ...lines.slice(end)].join("\n")
  return { action: "update", text, entry: table.join("\n").trimEnd() }
}

/** What setup would change for one client. Reads only; `applyPlan` writes. */
export const planSetup = (
  client: Client,
  launch: Launch,
  machine: Machine,
  read: Read = readIfExists,
): Result.Result<Plan, Failure> => {
  const info = CLIENT_INFO[client]
  const path = info.path(machine)
  const current = read(path)
  const planned =
    info.format === "toml"
      ? Result.succeed(planToml(current, launch))
      : planJson(info, path, current, launch)
  return Result.map(planned, (p) => ({
    ...p,
    client,
    label: info.label,
    path,
    launch,
    restart: info.restart,
  }))
}

/**
 * Write a plan: replace the file atomically, keeping its permissions and writing through a
 * symlink (dotfile managers link these files). Unchanged plans write nothing.
 */
export const applyPlan = (plan: Plan): void => {
  if (plan.action === "unchanged") return
  const exists = existsSync(plan.path)
  const target = exists ? realpathSync(plan.path) : plan.path
  mkdirSync(dirname(target), { recursive: true })
  const temporary = `${target}.loadpath-${process.pid}.tmp`
  writeFileSync(temporary, plan.text, { mode: 0o600 })
  if (exists) chmodSync(temporary, statSync(target).mode & 0o777)
  renameSync(temporary, target)
}

const launchOf = (command: unknown, args: unknown): Launch | null =>
  typeof command === "string" &&
  Array.isArray(args) &&
  args.every((a): a is string => typeof a === "string")
    ? { command, args }
    : null

const tomlValue = (line: string | undefined): unknown => {
  if (line === undefined) return undefined
  try {
    // Setup writes basic strings and arrays of them, which read as JSON.
    return JSON.parse(line.slice(line.indexOf("=") + 1).trim())
  } catch {
    return undefined
  }
}

/**
 * The "loadpath" entry a client's config holds now: its launch, null when the file or the entry is
 * not there, or a failure saying why the file cannot be read. Reads only (`loadpath doctor`).
 */
export const installedLaunch = (
  client: Client,
  machine: Machine,
  read: Read = readIfExists,
): Result.Result<Launch | null, string> => {
  const info = CLIENT_INFO[client]
  const path = info.path(machine)
  const text = read(path)
  if (text === null || text.trim() === "") return Result.succeed(null)
  if (info.format === "toml") {
    const lines = text.split("\n")
    const start = lines.findIndex((l) => TABLE_RE.test(l))
    if (start < 0) return Result.succeed(null)
    const after = lines.findIndex((l, i) => i > start && ANY_TABLE_RE.test(l))
    const body = lines.slice(start + 1, after < 0 ? lines.length : after)
    const value = (key: string) => tomlValue(body.find((l) => keyOf(l) === key))
    const launch = launchOf(value("command"), value("args") ?? [])
    return launch === null
      ? Result.fail(`${path} has a [mcp_servers.${SERVER_NAME}] table without a command`)
      : Result.succeed(launch)
  }
  let doc: unknown
  try {
    doc = JSON.parse(text)
  } catch {
    return Result.fail(`${path} is not valid JSON`)
  }
  const servers = isRecord(doc) ? doc["mcpServers"] : undefined
  const entry = isRecord(servers) ? servers[SERVER_NAME] : undefined
  if (entry === undefined) return Result.succeed(null)
  const launch = isRecord(entry) ? launchOf(entry["command"], entry["args"] ?? []) : null
  return launch === null
    ? Result.fail(`${path} has a "${SERVER_NAME}" server without a command`)
    : Result.succeed(launch)
}
