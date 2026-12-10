import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  type Connections,
  clientStatuses,
  connectClient,
  disconnectClient,
  repairClients,
} from "../src/agent-connections.ts"

/*
 * The Connect your agent dialog's side in main: which agents are on this computer and whether
 * their config starts Loadpath, Connect and Disconnect, and the repair at launch of entries that
 * name a connector that is gone or another copy of the app. Every test has a home of its own:
 * no real agent config is read or written.
 */

const write = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

/** A fake app with its bundled connector, in a home of its own. */
const world = (): Connections & { readonly connector: string } => {
  const home = tempDir("loadpath-connections-")
  const connector = join(home, "Apps", "Loadpath.app", "Contents", "Resources", "cli", "loadpath")
  write(connector, "#!/bin/sh\n")
  chmodSync(connector, 0o755)
  return {
    machine: { home, platform: "darwin", env: {}, applications: [join(home, "Apps")] },
    launch: { command: connector, args: ["mcp"] },
    transient: null,
    connector,
  }
}

const cursorFile = (c: Connections) => join(c.machine.home, ".cursor", "mcp.json")
const readDoc = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown)),
)
const readServers = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Struct({ mcpServers: Schema.Record(Schema.String, Schema.Unknown) }),
  ),
)
const servers = (path: string) => readServers(readFileSync(path, "utf8")).mcpServers

const status = (c: Connections, client: string) =>
  clientStatuses(c).find((s) => s.client === client)

describe("the agents the dialog lists", () => {
  it("lists every supported agent, found by its folder or app, none connected", () => {
    const c = world()
    mkdirSync(join(c.machine.home, ".codex"))
    mkdirSync(join(c.machine.home, "Apps", "Cursor.app"))
    const list = clientStatuses(c)
    expect(list.map((s) => s.client)).toEqual([
      "claude-desktop",
      "claude",
      "cursor",
      "codex",
      "gemini",
    ])
    expect(list.filter((s) => s.found).map((s) => s.client)).toEqual(["cursor", "codex"])
    expect(list.every((s) => s.state === "none")).toBe(true)
  })

  it("says an entry whose connector is gone is broken, and a file it cannot read why", () => {
    const c = world()
    write(
      cursorFile(c),
      JSON.stringify({ mcpServers: { loadpath: { command: "/gone/loadpath", args: ["mcp"] } } }),
    )
    write(join(c.machine.home, ".gemini", "settings.json"), "{ not json")
    expect(status(c, "cursor")?.state).toBe("broken")
    expect(status(c, "gemini")).toMatchObject({
      state: "unreadable",
      problem: expect.stringMatching(/not valid JSON/),
    })
  })

  it("counts a `loadpath` on PATH as connected", () => {
    const c = world()
    write(
      join(c.machine.home, ".claude.json"),
      JSON.stringify({ mcpServers: { loadpath: { command: "loadpath", args: ["mcp"] } } }),
    )
    expect(status(c, "claude")?.state).toBe("connected")
  })
})

describe("Connect and Disconnect", () => {
  it("connects an agent to this app's connector, keeping its other servers", () => {
    const c = world()
    write(cursorFile(c), JSON.stringify({ mcpServers: { other: { command: "other" } } }))
    const answer = connectClient(c, "cursor")
    expect(answer).toMatchObject({ ok: true, said: expect.stringMatching(/Cursor/) })
    expect(servers(cursorFile(c))).toEqual({
      other: { command: "other" },
      loadpath: { command: c.connector, args: ["mcp"] },
    })
    expect(answer.clients.find((s) => s.client === "cursor")?.state).toBe("connected")
    expect(existsSync(`${cursorFile(c)}.loadpath-backup`)).toBe(true)
  })

  it("disconnects, leaving the other servers", () => {
    const c = world()
    write(cursorFile(c), JSON.stringify({ mcpServers: { other: { command: "other" } } }))
    connectClient(c, "cursor")
    const answer = disconnectClient(c, "cursor")
    expect(answer.ok).toBe(true)
    expect(servers(cursorFile(c))).toEqual({ other: { command: "other" } })
    expect(answer.clients.find((s) => s.client === "cursor")?.state).toBe("none")
  })

  it("refuses a file it cannot read, saying why, and leaves it alone", () => {
    const c = world()
    write(cursorFile(c), "{ not json")
    const answer = connectClient(c, "cursor")
    expect(answer).toMatchObject({ ok: false, said: expect.stringMatching(/not valid JSON/) })
    expect(readFileSync(cursorFile(c), "utf8")).toBe("{ not json")
  })

  it("connects Codex in its TOML", () => {
    const c = world()
    write(join(c.machine.home, ".codex", "config.toml"), 'model = "gpt-5"\n')
    expect(connectClient(c, "codex").ok).toBe(true)
    expect(readFileSync(join(c.machine.home, ".codex", "config.toml"), "utf8")).toContain(
      `[mcp_servers.loadpath]\ncommand = ${JSON.stringify(c.connector)}`,
    )
    expect(status(c, "codex")?.state).toBe("connected")
  })
})

describe("repair at launch", () => {
  it("points an entry whose connector is gone at this app's, keeping its flags", () => {
    const c = world()
    write(
      cursorFile(c),
      JSON.stringify({
        mcpServers: {
          other: { command: "/gone/other" },
          loadpath: {
            command: "/gone/Loadpath.app/Contents/Resources/cli/loadpath",
            args: ["mcp", "--wait", "100"],
            env: { A: "1" },
          },
        },
      }),
    )
    const repaired = repairClients(c)
    expect(repaired).toEqual([expect.stringMatching(/^Cursor: .*gone.*this app/)])
    expect(servers(cursorFile(c))).toEqual({
      other: { command: "/gone/other" },
      loadpath: { command: c.connector, args: ["mcp", "--wait", "100"], env: { A: "1" } },
    })
    expect(repairClients(c)).toEqual([])
  })

  it("points an entry at another copy of the app (a disk image, Downloads) at this one", () => {
    const c = world()
    const old = join(
      c.machine.home,
      "Downloads",
      "Loadpath.app",
      "Contents",
      "Resources",
      "cli",
      "loadpath",
    )
    write(old, "#!/bin/sh\n")
    write(
      join(c.machine.home, ".claude.json"),
      JSON.stringify({
        numStartups: 3,
        mcpServers: { loadpath: { type: "stdio", command: old, args: ["mcp"] } },
      }),
    )
    expect(repairClients(c)).toEqual([expect.stringMatching(/^Claude Code: .*another copy/)])
    expect(readDoc(readFileSync(join(c.machine.home, ".claude.json"), "utf8"))).toEqual({
      numStartups: 3,
      mcpServers: { loadpath: { type: "stdio", command: c.connector, args: ["mcp"] } },
    })
  })

  // On Windows every entry starts cmd, which runs the app's loadpath.cmd: the batch file is the
  // connector that must be there, and the one a repair replaces. (The machine is this one, so its
  // files are real; the launch is the Windows app's.)
  it("looks through cmd at the Windows app's batch file", () => {
    const home = tempDir("loadpath-connections-")
    const connector = join(home, "Programs", "Loadpath", "resources", "cli", "loadpath.cmd")
    write(connector, "@echo off\r\n")
    const c: Connections = {
      machine: { home, platform: "linux", env: {} },
      launch: { command: "cmd", args: ["/d", "/c", connector, "mcp"] },
      transient: null,
    }
    const gone = join(home, "Old", "Loadpath", "resources", "cli", "loadpath.cmd")
    write(
      cursorFile(c),
      JSON.stringify({
        mcpServers: {
          loadpath: { command: "cmd", args: ["/d", "/c", gone, "mcp", "--wait", "100"] },
        },
      }),
    )
    expect(status(c, "cursor")?.state).toBe("broken")
    expect(repairClients(c)).toEqual([expect.stringMatching(/^Cursor: .*gone.*this app/)])
    expect(servers(cursorFile(c))).toEqual({
      loadpath: { command: "cmd", args: ["/d", "/c", connector, "mcp", "--wait", "100"] },
    })
    expect(status(c, "cursor")?.state).toBe("connected")
    expect(repairClients(c)).toEqual([])
    // Another copy of the app (a portable .exe's unpacked folder) is pointed at this one.
    const other = join(home, "Downloads", "Loadpath", "resources", "cli", "loadpath.cmd")
    write(other, "@echo off\r\n")
    write(
      cursorFile(c),
      JSON.stringify({
        mcpServers: { loadpath: { command: "cmd", args: ["/d", "/c", other, "mcp"] } },
      }),
    )
    expect(repairClients(c)).toEqual([expect.stringMatching(/^Cursor: .*another copy/)])
  })

  // An AppImage or the portable .exe runs from a folder that is gone once it quits: an agent's
  // config naming it would break, so nothing is written or repointed there.
  it("writes nothing while the app runs from a temporary place", () => {
    const c = { ...world(), transient: "An AppImage is mounted at a new place every time." }
    const answer = connectClient(c, "cursor")
    expect(answer.ok).toBe(false)
    expect(answer.said).toContain("AppImage")
    expect(existsSync(cursorFile(c))).toBe(false)
    write(
      cursorFile(c),
      JSON.stringify({ mcpServers: { loadpath: { command: "/gone/x/resources/cli/loadpath" } } }),
    )
    expect(repairClients(c)).toEqual([])
  })

  it("leaves working entries, other programs' commands and unreadable files alone", () => {
    const c = world()
    const onPath = JSON.stringify({
      mcpServers: { loadpath: { command: "loadpath", args: ["mcp"] } },
    })
    write(join(c.machine.home, ".claude.json"), onPath)
    const mine = JSON.stringify({
      mcpServers: { loadpath: { command: c.connector, args: ["mcp"] } },
    })
    write(cursorFile(c), mine)
    write(join(c.machine.home, ".gemini", "settings.json"), "{ not json")
    expect(repairClients(c)).toEqual([])
    expect(readFileSync(join(c.machine.home, ".claude.json"), "utf8")).toBe(onPath)
    expect(readFileSync(cursorFile(c), "utf8")).toBe(mine)
    expect(readFileSync(join(c.machine.home, ".gemini", "settings.json"), "utf8")).toBe(
      "{ not json",
    )
  })
})
