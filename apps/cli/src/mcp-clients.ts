import { existsSync, readFileSync } from "node:fs"
import { posix, win32 } from "node:path"
import { Result } from "effect"
import { type LoadpathError, loadpathError } from "@loadpath/contracts"
import { AGENT_CLIENTS, type AgentClient } from "@loadpath/contracts/desktop"
import { errnoCode } from "@loadpath/tools"
import { commandFor } from "@loadpath/packaging/cli-launcher"
import type { SelfCommand } from "./install.ts"

/*
 * Where each MCP client keeps its user-level server list, and the one edit `loadpath mcp setup`
 * makes there: an entry named "loadpath" that starts the local server, or its removal. Planning is
 * pure (a file reader goes in, the new file text comes out), so the command can print a dry run,
 * the desktop app can show what is set up, and tests run against temporary folders. Other servers
 * and other keys of the entry are kept; running it again changes nothing. Writing a plan is
 * mcp-config-write.ts's.
 */

export const SERVER_NAME = "loadpath"

export const CLIENTS = AGENT_CLIENTS
export type Client = AgentClient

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
  /** Where apps are installed, searched for a client's app (macOS: ~/Applications, /Applications). */
  readonly applications?: readonly string[]
}

/** The Applications folders of a Mac; elsewhere clients are found by their folders only. */
export const applicationsOf = (home: string, platform: NodeJS.Platform): readonly string[] =>
  platform === "darwin" ? [posix.join(home, "Applications"), "/Applications"] : []

/** Paths of the machine's own OS: a Windows machine's are joined with backslashes. */
const joinOn = (m: Machine): typeof posix.join => (m.platform === "win32" ? win32 : posix).join

interface ClientInfo {
  readonly label: string
  /**
   * An app opened from the Dock or Start menu reads this config: it has no login-shell PATH, so
   * give absolute paths. That includes a terminal client whose desktop app shares its config.
   */
  readonly gui: boolean
  readonly path: (m: Machine) => string
  /** Paths whose presence says the client is on this computer: its folders, its app. */
  readonly markers: (m: Machine) => readonly string[]
  readonly format: "json" | "toml"
  /** JSON clients: the shape of one server entry. */
  readonly entry?: (launch: Launch) => Readonly<Record<string, unknown>>
  readonly restart: string
}

const plain = (launch: Launch) => ({ command: launch.command, args: [...launch.args] })

const appData = (m: Machine): string => {
  if (m.platform === "darwin") return joinOn(m)(m.home, "Library", "Application Support")
  if (m.platform === "win32") return m.env["APPDATA"] ?? joinOn(m)(m.home, "AppData", "Roaming")
  return m.env["XDG_CONFIG_HOME"] ?? joinOn(m)(m.home, ".config")
}

const apps = (m: Machine, name: string): readonly string[] =>
  (m.applications ?? []).map((dir) => joinOn(m)(dir, name))

const claudeDir = (m: Machine) => m.env["CLAUDE_CONFIG_DIR"] ?? m.home
const codexHome = (m: Machine) => m.env["CODEX_HOME"] ?? joinOn(m)(m.home, ".codex")

export const CLIENT_INFO: Readonly<Record<Client, ClientInfo>> = {
  claude: {
    label: "Claude Code",
    // The desktop app's Code tab reads ~/.claude.json too (code.claude.com/docs/en/desktop).
    gui: true,
    // User scope: the top-level mcpServers of ~/.claude.json (or of $CLAUDE_CONFIG_DIR/.claude.json).
    path: (m) => joinOn(m)(claudeDir(m), ".claude.json"),
    markers: (m) => [joinOn(m)(claudeDir(m), ".claude.json"), joinOn(m)(m.home, ".claude")],
    format: "json",
    entry: (launch) => ({ type: "stdio", ...plain(launch) }),
    restart: "Start a new Claude Code session (or run /mcp) to connect.",
  },
  "claude-desktop": {
    label: "Claude Desktop",
    gui: true,
    path: (m) => joinOn(m)(appData(m), "Claude", "claude_desktop_config.json"),
    markers: (m) => [joinOn(m)(appData(m), "Claude"), ...apps(m, "Claude.app")],
    format: "json",
    entry: plain,
    restart: "Quit and reopen Claude Desktop to connect.",
  },
  cursor: {
    label: "Cursor",
    gui: true,
    path: (m) => joinOn(m)(m.home, ".cursor", "mcp.json"),
    markers: (m) => [joinOn(m)(m.home, ".cursor"), ...apps(m, "Cursor.app")],
    format: "json",
    entry: plain,
    restart: "Reload Cursor's MCP servers (Settings > MCP) or restart Cursor to connect.",
  },
  codex: {
    label: "Codex",
    // The ChatGPT desktop app shares this file (learn.chatgpt.com/docs/extend/mcp).
    gui: true,
    path: (m) => joinOn(m)(codexHome(m), "config.toml"),
    markers: (m) => [codexHome(m)],
    format: "toml",
    restart: "Start a new Codex session to connect.",
  },
  gemini: {
    label: "Gemini CLI",
    gui: false,
    path: (m) => joinOn(m)(m.home, ".gemini", "settings.json"),
    markers: (m) => [joinOn(m)(m.home, ".gemini")],
    format: "json",
    entry: plain,
    restart: "Start a new Gemini CLI session to connect.",
  },
}

/** Whether the client is on this computer: its config folder or its app is there. */
export const clientFound = (
  client: Client,
  machine: Machine,
  exists: (path: string) => boolean = existsSync,
): boolean => CLIENT_INFO[client].markers(machine).some(exists)

/**
 * The launch for one client. Terminal-only clients run `loadpath mcp` when `loadpath` is on PATH;
 * clients the Dock may start, and any client when it is not, get the command that started this CLI by absolute
 * path: the app's `loadpath` link or launcher (valid across app updates), or Node and the
 * checkout's script.
 */
export const launchFor = (
  client: Client,
  onPath: boolean,
  self: SelfCommand,
  platform: NodeJS.Platform,
): Launch => {
  const os = platform === "win32" ? "win32" : platform === "darwin" ? "darwin" : "linux"
  return onPath && !CLIENT_INFO[client].gui
    ? commandFor(os, "loadpath", ["mcp"])
    : commandFor(os, self.command, [...self.args, "mcp"])
}

type Action = "create" | "add" | "update" | "remove" | "unchanged"

export interface Plan {
  readonly client: Client
  readonly label: string
  readonly format: "json" | "toml"
  readonly path: string
  readonly action: Action
  /** What the entry will start; null when the entry is removed. */
  readonly launch: Launch | null
  /** The file as the plan read it (null: there was none). Writing refuses if it has changed. */
  readonly before: string | null
  /** The whole file after the change (equal to the current text when unchanged). */
  readonly text: string
  /** The server entry as it will read in the file, for printing; "" when removed. */
  readonly entry: string
  readonly restart: string
}

export type Read = (path: string) => string | null

export const readIfExists: Read = (path) => {
  try {
    return readFileSync(path, "utf8")
  } catch (error) {
    if (errnoCode(error) === "ENOENT") return null
    throw error
  }
}

export const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v)

const refuse = (path: string, problem: string): LoadpathError =>
  loadpathError(
    "ClientConfigUnreadable",
    `${path} ${problem}; nothing was changed.`,
    "Fix or move the file aside, then run the setup again. `--dry-run` shows the entry to add by hand.",
  )

const sameEntry = (a: Readonly<Record<string, unknown>>, b: Readonly<Record<string, unknown>>) =>
  Object.keys(b).every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]))

type Planned = Pick<Plan, "action" | "text" | "entry">

/** A JSON config as an object and its server list, or why it cannot be edited. */
const readJson = (
  path: string,
  current: string | null,
): Result.Result<
  {
    readonly doc: Readonly<Record<string, unknown>>
    readonly servers: Readonly<Record<string, unknown>>
  },
  LoadpathError
> => {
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
  return Result.succeed({ doc, servers })
}

const planJson = (
  info: ClientInfo,
  path: string,
  current: string | null,
  launch: Launch,
): Result.Result<Planned, LoadpathError> =>
  Result.map(readJson(path, current), ({ doc, servers }) => {
    const wanted = info.entry?.(launch) ?? plain(launch)
    const existing = servers[SERVER_NAME]
    const entry = isRecord(existing) ? { ...existing, ...wanted } : wanted
    const shown = JSON.stringify({ [SERVER_NAME]: entry }, null, 2)
    if (isRecord(existing) && sameEntry(existing, wanted))
      return { action: "unchanged", text: current ?? "", entry: shown }
    const text = `${JSON.stringify({ ...doc, mcpServers: { ...servers, [SERVER_NAME]: entry } }, null, 2)}\n`
    const action: Action = current === null ? "create" : existing === undefined ? "add" : "update"
    return { action, text, entry: shown }
  })

const removeJson = (path: string, current: string | null): Result.Result<Planned, LoadpathError> =>
  Result.map(readJson(path, current), ({ doc, servers }) => {
    if (current === null || !(SERVER_NAME in servers))
      return { action: "unchanged", text: current ?? "", entry: "" }
    const others = Object.fromEntries(Object.entries(servers).filter(([k]) => k !== SERVER_NAME))
    return {
      action: "remove",
      text: `${JSON.stringify({ ...doc, mcpServers: others }, null, 2)}\n`,
      entry: "",
    }
  })

// TOML: only the [mcp_servers.loadpath] table (and, on removal, the tables under it) is touched,
// line by line, so comments and every other table survive byte for byte. Keys other than command
// and args (env, cwd) are kept.

const TABLE_RE = new RegExp(
  `^\\s*\\[\\s*mcp_servers\\s*\\.\\s*"?${SERVER_NAME}"?\\s*\\]\\s*(#.*)?$`,
)
/** The loadpath table or one under it ([mcp_servers.loadpath.env]). */
const OWN_TABLE_RE = new RegExp(
  `^\\s*\\[\\s*mcp_servers\\s*\\.\\s*"?${SERVER_NAME}"?\\s*(\\.[^\\]]*)?\\]\\s*(#.*)?$`,
)
const ANY_TABLE_RE = /^\s*\[/
const COMMENT_RE = /^\s*#/
const tomlString = (s: string) => JSON.stringify(s)
const keyOf = (line: string) => /^\s*([A-Za-z0-9_-]+)\s*=/.exec(line)?.[1]

const planToml = (current: string | null, launch: Launch): Planned => {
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

/**
 * The line numbers of loadpath's own tables: each from its header to the next table, less the
 * comments right above that next table, which belong to it.
 */
const ownTableLines = (lines: readonly string[]): ReadonlySet<number> => {
  const own = new Set<number>()
  lines.forEach((line, start) => {
    if (!OWN_TABLE_RE.test(line)) return
    const next = lines.findIndex((l, i) => i > start && ANY_TABLE_RE.test(l))
    let end = next < 0 ? lines.length : next
    while (end - 1 > start && COMMENT_RE.test(lines[end - 1] ?? "")) end -= 1
    for (let i = start; i < end; i++) own.add(i)
  })
  return own
}

const removeToml = (current: string | null): Planned => {
  if (current === null) return { action: "unchanged", text: "", entry: "" }
  const lines = current.split("\n")
  const own = ownTableLines(lines)
  if (own.size === 0) return { action: "unchanged", text: current, entry: "" }
  return {
    action: "remove",
    text: lines.filter((_, i) => !own.has(i)).join("\n"),
    entry: "",
  }
}

/** The lines of a TOML config outside loadpath's own tables, blank lines left out. */
export const tomlOthers = (text: string): readonly string[] => {
  const lines = text.split("\n")
  const own = ownTableLines(lines)
  return lines.filter((l, i) => !own.has(i) && l.trim() !== "")
}

const plan = (
  client: Client,
  machine: Machine,
  read: Read,
  launch: Launch | null,
  make: (
    info: ClientInfo,
    path: string,
    current: string | null,
  ) => Result.Result<Planned, LoadpathError>,
): Result.Result<Plan, LoadpathError> => {
  const info = CLIENT_INFO[client]
  const path = info.path(machine)
  const before = read(path)
  return Result.map(make(info, path, before), (p) => ({
    ...p,
    client,
    label: info.label,
    format: info.format,
    path,
    launch,
    before,
    restart: info.restart,
  }))
}

/** What setup would change for one client. Reads only; `applyPlan` writes. */
export const planSetup = (
  client: Client,
  launch: Launch,
  machine: Machine,
  read: Read = readIfExists,
): Result.Result<Plan, LoadpathError> =>
  plan(client, machine, read, launch, (info, path, current) =>
    info.format === "toml"
      ? Result.succeed(planToml(current, launch))
      : planJson(info, path, current, launch),
  )

/** What removing the loadpath entry would change for one client. Reads only. */
export const planRemove = (
  client: Client,
  machine: Machine,
  read: Read = readIfExists,
): Result.Result<Plan, LoadpathError> =>
  plan(client, machine, read, null, (info, path, current) =>
    info.format === "toml" ? Result.succeed(removeToml(current)) : removeJson(path, current),
  )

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
