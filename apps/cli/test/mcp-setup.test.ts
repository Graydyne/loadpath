import { spawnSync } from "node:child_process"
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
  existsSync,
} from "node:fs"
import { dirname, join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { Result, Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  CLIENTS,
  CLIENT_INFO,
  type Client,
  type Launch,
  type Machine,
  clientFound,
  launchFor,
  planRemove,
  planSetup,
} from "../src/mcp-clients.ts"
import { applyPlan, backupOf } from "../src/mcp-config-write.ts"
import { installOf, selfCommand } from "../src/install.ts"

/*
 * `loadpath mcp setup <client>` against temporary homes only: every test builds its own machine
 * (home, platform, env), so no real client config is ever read or written.
 */

const BIN = join(import.meta.dirname, "..", "bin", "loadpath.js")
const LAUNCH: Launch = { command: "loadpath", args: ["mcp"] }

const machine = (overrides: Partial<Machine> = {}): Machine => ({
  home: tempDir("loadpath-setup-"),
  platform: "darwin",
  env: {},
  ...overrides,
})

const setup = (client: Client, m: Machine, launch: Launch = LAUNCH) => {
  const plan = planSetup(client, launch, m)
  if (Result.isFailure(plan)) throw new Error(plan.failure.message)
  const applied = applyPlan(plan.success)
  if (Result.isFailure(applied)) throw new Error(applied.failure.message)
  return plan.success
}

const write = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

const ServerEntry = Schema.Struct({
  command: Schema.optionalKey(Schema.String),
  args: Schema.optionalKey(Schema.Array(Schema.String)),
  env: Schema.optionalKey(Schema.Unknown),
  type: Schema.optionalKey(Schema.String),
})
/** A client's config file: its servers, and every other key kept as it is. */
const Doc = Schema.StructWithRest(
  Schema.Struct({ mcpServers: Schema.Record(Schema.String, ServerEntry) }),
  [Schema.Record(Schema.String, Schema.Unknown)],
)
const json = (path: string) =>
  Schema.decodeSync(Schema.fromJsonString(Doc))(readFileSync(path, "utf8"))
const readReply = Schema.decodeSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
)

describe("where each client keeps its servers", () => {
  const home = "/home/maya"
  it.each<[Client, Partial<Machine>, string]>([
    ["claude", {}, "/home/maya/.claude.json"],
    ["claude", { env: { CLAUDE_CONFIG_DIR: "/cfg/claude" } }, "/cfg/claude/.claude.json"],
    [
      "claude-desktop",
      { platform: "darwin" },
      "/home/maya/Library/Application Support/Claude/claude_desktop_config.json",
    ],
    [
      "claude-desktop",
      { platform: "linux" },
      "/home/maya/.config/Claude/claude_desktop_config.json",
    ],
    [
      "claude-desktop",
      { platform: "win32", home: "C:\\Users\\maya", env: { APPDATA: "D:\\roaming" } },
      "D:\\roaming\\Claude\\claude_desktop_config.json",
    ],
    [
      "claude-desktop",
      { platform: "win32", home: "C:\\Users\\maya" },
      "C:\\Users\\maya\\AppData\\Roaming\\Claude\\claude_desktop_config.json",
    ],
    [
      "cursor",
      { platform: "win32", home: "C:\\Users\\maya" },
      "C:\\Users\\maya\\.cursor\\mcp.json",
    ],
    ["claude", { platform: "win32", home: "C:\\Users\\José Ñ" }, "C:\\Users\\José Ñ\\.claude.json"],
    [
      "codex",
      { platform: "win32", home: "C:\\Users\\maya" },
      "C:\\Users\\maya\\.codex\\config.toml",
    ],
    [
      "gemini",
      { platform: "win32", home: "C:\\Users\\maya" },
      "C:\\Users\\maya\\.gemini\\settings.json",
    ],
    ["cursor", {}, "/home/maya/.cursor/mcp.json"],
    ["codex", {}, "/home/maya/.codex/config.toml"],
    ["codex", { env: { CODEX_HOME: "/cfg/codex" } }, "/cfg/codex/config.toml"],
    ["gemini", {}, "/home/maya/.gemini/settings.json"],
  ])("%s %j → %s", (client, overrides, expected) => {
    expect(CLIENT_INFO[client].path({ home, platform: "linux", env: {}, ...overrides })).toBe(
      expected,
    )
  })

  // Codex and Claude Code have desktop apps that read the same config as their terminal commands,
  // and an app opened from the Dock has no login-shell PATH: a bare "loadpath" was not found there.
  it("gives clients the Dock may start absolute paths, a terminal-only one the command on PATH", () => {
    const source = { command: "/bin/node", args: ["/x/loadpath.js"] }
    expect(launchFor("gemini", true, source, "darwin")).toEqual(LAUNCH)
    expect(launchFor("codex", false, source, "darwin")).toEqual({
      command: "/bin/node",
      args: ["/x/loadpath.js", "mcp"],
    })
    for (const client of ["claude", "claude-desktop", "codex", "cursor"] as const)
      expect(launchFor(client, true, source, "darwin").command, client).toBe("/bin/node")
  })

  // Inside the app the CLI was started by its launcher, through the link on PATH: GUI clients get
  // that link, which survives app updates, and no Node.
  it("gives GUI clients the app's command, as it was started", () => {
    const app = selfCommand(
      installOf(
        {
          LOADPATH_APP_RESOURCES: "/Applications/Loadpath.app/Contents/Resources",
          LOADPATH_APP_COMMAND: "/Users/maya/.local/bin/loadpath",
        },
        "/Users/maya",
        { node: "/bin/node", script: "/x/loadpath.js" },
      ),
    )
    expect(launchFor("cursor", true, app, "darwin")).toEqual({
      command: "/Users/maya/.local/bin/loadpath",
      args: ["mcp"],
    })
    expect(launchFor("codex", true, app, "darwin")).toEqual({
      command: "/Users/maya/.local/bin/loadpath",
      args: ["mcp"],
    })
  })

  // A Windows app's command is a batch file, loadpath.cmd. MCP clients start servers without a
  // shell, and Windows starts no batch file that way (Node refuses it outright since CVE-2024-27980):
  // cmd runs it. /d skips the person's cmd AutoRun.
  it("runs the app's batch file through cmd on Windows", () => {
    const app = selfCommand(
      installOf(
        {
          LOADPATH_APP_RESOURCES:
            "C:\\Users\\José Ñ\\AppData\\Local\\Programs\\Loadpath\\resources",
          LOADPATH_APP_COMMAND:
            "C:\\Users\\José Ñ\\AppData\\Local\\Programs\\Loadpath\\resources\\cli\\loadpath.cmd",
        },
        "C:\\Users\\José Ñ",
        { node: "C:\\node\\node.exe", script: "C:\\x\\loadpath.js" },
      ),
    )
    const cmd = app.command
    expect(launchFor("cursor", true, app, "win32")).toEqual({
      command: "cmd",
      args: ["/d", "/c", cmd, "mcp"],
    })
    expect(launchFor("gemini", true, app, "win32")).toEqual({
      command: "cmd",
      args: ["/d", "/c", "loadpath", "mcp"],
    })
    // Node from a checkout is a program: started as it is.
    const source = { command: "C:\\node\\node.exe", args: ["C:\\x\\loadpath.js"] }
    expect(launchFor("cursor", true, source, "win32")).toEqual({
      command: "C:\\node\\node.exe",
      args: ["C:\\x\\loadpath.js", "mcp"],
    })
    // Elsewhere nothing is wrapped.
    expect(launchFor("gemini", true, app, "linux")).toEqual(LAUNCH)
  })
})

describe("setup is idempotent and leaves everything else alone", () => {
  it.each(CLIENTS)("%s: creates the file, then changes nothing on a second run", (client) => {
    const m = machine()
    const first = setup(client, m)
    expect(first.action).toBe("create")
    const text = readFileSync(first.path, "utf8")
    const second = setup(client, m)
    expect(second.action).toBe("unchanged")
    expect(readFileSync(first.path, "utf8")).toBe(text)
  })

  it.each(["claude", "claude-desktop", "cursor", "gemini"] as const)(
    "%s: adds next to other servers and keys, and keeps extra keys of its own entry",
    (client) => {
      const m = machine()
      const path = CLIENT_INFO[client].path(m)
      write(
        path,
        JSON.stringify({
          theme: "dark",
          mcpServers: {
            other: { command: "other", args: [] },
          },
        }),
      )
      expect(setup(client, m).action).toBe("add")
      const doc = json(path)
      expect(doc["theme"]).toBe("dark")
      expect(doc.mcpServers.other).toEqual({ command: "other", args: [] })
      expect(doc.mcpServers.loadpath).toMatchObject({ command: "loadpath", args: ["mcp"] })
      if (client === "claude") expect(doc.mcpServers.loadpath?.type).toBe("stdio")

      const customised = {
        ...doc,
        mcpServers: {
          ...doc.mcpServers,
          loadpath: {
            ...doc.mcpServers.loadpath,
            env: { LOADPATH_TOKEN: "x" },
            args: ["mcp", "--headless"],
          },
        },
      }
      write(path, JSON.stringify(customised))
      expect(setup(client, m).action).toBe("update")
      expect(json(path).mcpServers.loadpath).toMatchObject({
        args: ["mcp"],
        env: { LOADPATH_TOKEN: "x" },
      })
      expect(setup(client, m).action).toBe("unchanged")
    },
  )

  it("codex: edits only its own table, keeping comments, other tables and its env", () => {
    const m = machine()
    const path = CLIENT_INFO.codex.path(m)
    const before = [
      'model = "gpt-5"',
      "# my servers",
      "[mcp_servers.other]",
      'command = "other"',
      "",
    ].join("\n")
    write(path, before)
    expect(setup("codex", m).action).toBe("add")
    expect(readFileSync(path, "utf8")).toBe(
      `${before.trimEnd()}\n\n[mcp_servers.loadpath]\ncommand = "loadpath"\nargs = ["mcp"]\n`,
    )
    const edited = readFileSync(path, "utf8")
      .replace('args = ["mcp"]', 'args = ["mcp", "--headless"]\nstartup_timeout_sec = 20')
      .concat('\n[mcp_servers.loadpath.env]\nLOADPATH_TOKEN = "x"\n')
    write(path, edited)
    expect(setup("codex", m).action).toBe("update")
    const after = readFileSync(path, "utf8")
    expect(after).toContain(
      '[mcp_servers.loadpath]\ncommand = "loadpath"\nargs = ["mcp"]\nstartup_timeout_sec = 20',
    )
    expect(after).toContain('[mcp_servers.loadpath.env]\nLOADPATH_TOKEN = "x"')
    expect(after.startsWith(before.trimEnd())).toBe(true)
    expect(setup("codex", m).action).toBe("unchanged")
  })

  it("refuses a file it cannot read as JSON and leaves it untouched", () => {
    const m = machine()
    const path = CLIENT_INFO.cursor.path(m)
    write(path, "{ not json")
    const plan = planSetup("cursor", LAUNCH, m)
    expect(Result.isFailure(plan) && plan.failure.message).toMatch(
      /is not valid JSON.*nothing was changed/,
    )
    expect(readFileSync(path, "utf8")).toBe("{ not json")
    write(path, JSON.stringify({ mcpServers: [] }))
    expect(Result.isFailure(planSetup("cursor", LAUNCH, m))).toBe(true)
  })

  it("keeps the file's permissions and writes through a symlink", () => {
    const m = machine()
    const real = join(m.home, "dotfiles", "claude.json")
    write(real, "{}\n")
    chmodSync(real, 0o600)
    symlinkSync(real, join(m.home, ".claude.json"))
    setup("claude", m)
    expect(statSync(join(m.home, ".claude.json")).isFile()).toBe(true)
    expect(json(real).mcpServers.loadpath?.command).toBe("loadpath")
    expect(statSync(real).mode & 0o777).toBe(0o600)
  })
})

const remove = (client: Client, m: Machine) => {
  const plan = planRemove(client, m)
  if (Result.isFailure(plan)) throw new Error(plan.failure.message)
  const applied = applyPlan(plan.success)
  if (Result.isFailure(applied)) throw new Error(applied.failure.message)
  return plan.success
}

describe("removing the loadpath entry", () => {
  it.each(["claude", "claude-desktop", "cursor", "gemini"] as const)(
    "%s: removes only its own entry, keeping every other server and key",
    (client) => {
      const m = machine()
      const path = CLIENT_INFO[client].path(m)
      write(
        path,
        JSON.stringify({ theme: "dark", mcpServers: { other: { command: "other", args: [] } } }),
      )
      setup(client, m)
      expect(remove(client, m).action).toBe("remove")
      expect(json(path)).toEqual({
        theme: "dark",
        mcpServers: { other: { command: "other", args: [] } },
      })
      expect(remove(client, m).action).toBe("unchanged")
    },
  )

  it("codex: removes its table and the tables under it, byte for byte around them", () => {
    const m = machine()
    const path = CLIENT_INFO.codex.path(m)
    const before = ['model = "gpt-5"', "# my servers", "[mcp_servers.other]", 'command = "other"']
    const after = ["[profiles.fast]", 'model = "gpt-5-mini"', ""]
    write(
      path,
      [
        ...before,
        "",
        "[mcp_servers.loadpath]",
        'command = "loadpath"',
        'args = ["mcp"]',
        "",
        "[mcp_servers.loadpath.env]",
        'LOADPATH_TOKEN = "x"',
        "",
        ...after,
      ].join("\n"),
    )
    expect(remove("codex", m).action).toBe("remove")
    expect(readFileSync(path, "utf8")).toBe([...before, "", ...after].join("\n"))
    expect(remove("codex", m).action).toBe("unchanged")
  })

  it("changes nothing when there is no file", () => {
    const m = machine()
    expect(remove("cursor", m).action).toBe("unchanged")
    expect(existsSync(CLIENT_INFO.cursor.path(m))).toBe(false)
  })
})

describe("writing a client's config safely", () => {
  it("backs the file up before it writes", () => {
    const m = machine()
    const path = CLIENT_INFO.cursor.path(m)
    const before = JSON.stringify({ mcpServers: { other: { command: "other" } } })
    write(path, before)
    setup("cursor", m)
    expect(readFileSync(backupOf(path), "utf8")).toBe(before)
  })

  it("refuses to write when the file changed after the plan was made", () => {
    const m = machine()
    const path = CLIENT_INFO.claude.path(m)
    write(path, "{}")
    const plan = planSetup("claude", LAUNCH, m)
    if (Result.isFailure(plan)) throw new Error(plan.failure.message)
    // Claude Code rewrites ~/.claude.json often: a write between plan and apply must not be lost.
    write(path, JSON.stringify({ numStartups: 2 }))
    const applied = applyPlan(plan.success)
    expect(Result.isFailure(applied) && applied.failure.message).toMatch(/changed/)
    expect(readFileSync(path, "utf8")).toBe(JSON.stringify({ numStartups: 2 }))
  })

  it("refuses a plan that would change another server, and writes nothing", () => {
    const m = machine()
    const path = CLIENT_INFO.cursor.path(m)
    const before = JSON.stringify({ mcpServers: { other: { command: "other" } } })
    write(path, before)
    const plan = planSetup("cursor", LAUNCH, m)
    if (Result.isFailure(plan)) throw new Error(plan.failure.message)
    const tampered = {
      ...plan.success,
      text: plan.success.text.replace('"other"', '"elsewhere"'),
    }
    const applied = applyPlan(tampered)
    expect(Result.isFailure(applied) && applied.failure.message).toMatch(/other/)
    expect(readFileSync(path, "utf8")).toBe(before)
  })
})

describe("whether a client is on this computer", () => {
  it.each<[Client, string]>([
    ["claude", ".claude"],
    ["cursor", ".cursor"],
    ["codex", ".codex"],
    ["gemini", ".gemini"],
    ["claude-desktop", "Library/Application Support/Claude"],
  ])("%s: found by its folder %s", (client, folder) => {
    const m = machine()
    expect(clientFound(client, m)).toBe(false)
    mkdirSync(join(m.home, folder), { recursive: true })
    expect(clientFound(client, m)).toBe(true)
  })

  it("finds Cursor and Claude Desktop by their apps", () => {
    const apps = tempDir("loadpath-apps-")
    const m = machine({ applications: [apps] })
    mkdirSync(join(apps, "Cursor.app"))
    mkdirSync(join(apps, "Claude.app"))
    expect(clientFound("cursor", m)).toBe(true)
    expect(clientFound("claude-desktop", m)).toBe(true)
    expect(clientFound("codex", m)).toBe(false)
  })
})

const runSetup = (home: string, ...args: string[]) => {
  const r = spawnSync(process.execPath, [BIN, "mcp", "setup", ...args], {
    encoding: "utf8",
    timeout: 60_000,
    // Only the temporary home: no CLAUDE_CONFIG_DIR, CODEX_HOME or APPDATA from this machine.
    env: { HOME: home, USERPROFILE: home, PATH: dirname(process.execPath) },
  })
  return { code: r.status, stdout: r.stdout, stderr: r.stderr }
}

describe("loadpath mcp setup (the command)", () => {
  it("prints the change on --dry-run and writes nothing", () => {
    const home = tempDir("loadpath-setup-cli-")
    const r = runSetup(home, "codex", "--dry-run", "--human")
    expect(r.code).toBe(0)
    expect(r.stdout).toContain(`Codex: would create ${join(home, ".codex", "config.toml")}`)
    expect(r.stdout).toContain("[mcp_servers.loadpath]")
    expect(r.stdout).toContain('args = ["')
    expect(existsSync(join(home, ".codex"))).toBe(false)
  })

  it("writes, then reports unchanged, with --json", () => {
    const home = tempDir("loadpath-setup-cli-")
    const first = readReply(runSetup(home, "cursor", "--json").stdout)
    expect(first).toMatchObject({ ok: true, client: "cursor", action: "create", written: true })
    // Cursor starts from the Dock without the shell's PATH: Node and the script by absolute path.
    expect(first["server"]).toMatchObject({ command: process.execPath })
    const second = readReply(runSetup(home, "cursor", "--json").stdout)
    expect(second).toMatchObject({ action: "unchanged", written: false })
  })

  it("names the supported clients for an unknown one", () => {
    const home = tempDir("loadpath-setup-cli-")
    const r = runSetup(home, "vscode", "--human")
    expect(r.code).toBe(2)
    expect(r.stderr).toContain('"vscode" is not a client loadpath can set up')
    expect(r.stderr).toContain("claude-desktop|claude|cursor|codex|gemini")
  })

  it("removes the entry with --remove, then reports unchanged", () => {
    const home = tempDir("loadpath-setup-cli-")
    readReply(runSetup(home, "cursor", "--json").stdout)
    const removed = readReply(runSetup(home, "cursor", "--remove", "--json").stdout)
    expect(removed).toMatchObject({ ok: true, action: "remove", written: true })
    expect(json(join(home, ".cursor", "mcp.json")).mcpServers).toEqual({})
    const again = readReply(runSetup(home, "cursor", "--remove", "--json").stdout)
    expect(again).toMatchObject({ action: "unchanged", written: false })
  })
})
