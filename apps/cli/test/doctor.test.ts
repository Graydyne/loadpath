import { spawnSync } from "node:child_process"
import { createServer } from "node:net"
import { chmodSync, mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { AgentTokenMissing, RPC_PROTOCOL, acceptApp } from "@loadpath/contracts"
import { osFor } from "@loadpath/tools"
import { tempDir } from "@loadpath/temp/testing"
import { Result, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { type Check, type DoctorEnv, doctorExit, runDoctor } from "../src/doctor-checks.ts"

/*
 * `loadpath doctor` against temporary homes only: every test builds its own home, token folder
 * and study folder, and fakes the tool probes, so no real client config or token is read.
 */

const BIN = join(import.meta.dirname, "..", "bin", "loadpath.js")
const temp = tempDir

/** An executable file standing in for a binary. */
const binary = (dir: string, name: string): string => {
  const path = join(dir, name)
  writeFileSync(path, "#!/bin/sh\n")
  chmodSync(path, 0o755)
  return path
}

const writeToken = (dir: string, port: number, pid: number, mode = 0o600) => {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const file = join(dir, `agent-token-${port}`)
  writeFileSync(file, JSON.stringify({ port, token: "t", pid }))
  chmodSync(file, mode)
  return file
}

/** A machine where everything is right; each test breaks what it is about. */
const healthy = (overrides: Partial<DoctorEnv> = {}): DoctorEnv => {
  const home = temp("loadpath-doctor-home-")
  const bin = temp("loadpath-doctor-bin-")
  const tokenDir = join(home, ".loadpath")
  writeToken(tokenDir, 7878, process.pid)
  writeFileSync(
    join(home, ".claude.json"),
    JSON.stringify({
      mcpServers: { loadpath: { command: binary(bin, "loadpath"), args: ["mcp"] } },
    }),
  )
  return {
    nodeVersion: "24.2.0",
    tools: {
      ccx: binary(bin, "ccx"),
      python: binary(bin, "python"),
      gmsh: binary(bin, "gmsh"),
      gmshHelpers: bin,
    },
    workDir: temp("loadpath-doctor-study-"),
    machine: { home, platform: "darwin", env: { PATH: bin } },
    os: osFor("darwin"),
    tokenDirs: [tokenDir],
    run: async ({ command }) =>
      command.endsWith("ccx")
        ? { ran: true, exitCode: 0, stdout: " Job finished\n", stderr: "" }
        : { ran: true, exitCode: 0, stdout: "4.15.0\n", stderr: "" },
    isAlive: (pid) => pid === process.pid,
    health: async () => ({ update: null }),
    hello: async () =>
      Result.succeed({ version: "0.1.3", protocol: RPC_PROTOCOL, connector: null }),
    agentPort: 7878,
    backupProblem: async () => null,
    lookUpToken: async () =>
      Result.succeed({ token: "t", from: join(tokenDir, "agent-token-7878"), via: "file" }),
    ...overrides,
  }
}

const byId = (checks: readonly Check[], id: string): Check => {
  const check = checks.find((c) => c.id === id)
  if (check === undefined) throw new Error(`no ${id} check in ${checks.map((c) => c.id).join()}`)
  return check
}

describe("loadpath doctor", () => {
  it("passes every check on a healthy machine and exits 0", async () => {
    const checks = await runDoctor(healthy())
    expect(checks.map((c) => `${c.id} ${c.status}`)).toEqual([
      "node pass",
      "ccx pass",
      "gmsh pass",
      "python pass",
      "study-folder pass",
      "agent-token:7878 pass",
      "mcp:claude pass",
      "server pass",
    ])
    expect(byId(checks, "ccx").message).toContain("PaStiX")
    expect(byId(checks, "server").message).toContain(
      `7878 (Loadpath 0.1.3, protocol ${RPC_PROTOCOL})`,
    )
    expect(doctorExit(checks)).toBe(0)
  })

  it("fails an old Node, a missing ccx and a Python without gmsh, each with its fix", async () => {
    const env = healthy()
    const checks = await runDoctor({
      ...env,
      nodeVersion: "22.9.0",
      tools: { ...env.tools, ccx: null },
      run: async () => ({
        ran: true,
        exitCode: 1,
        stdout: "",
        stderr: "ModuleNotFoundError: No module named 'gmsh'",
      }),
    })
    expect(byId(checks, "node")).toMatchObject({
      status: "fail",
      fix: expect.stringContaining("24"),
    })
    expect(byId(checks, "ccx")).toMatchObject({
      status: "fail",
      fix: expect.stringContaining("scripts/setup-tools.sh"),
    })
    expect(byId(checks, "python")).toMatchObject({
      status: "fail",
      message: expect.stringContaining("No module named 'gmsh'"),
    })
    expect(doctorExit(checks)).toBe(1)
  })

  it("warns when ccx is not the PaStiX build", async () => {
    const checks = await runDoctor(
      healthy({
        run: async ({ command }) =>
          command.endsWith("ccx")
            ? {
                ran: true,
                exitCode: 0,
                stdout: " *ERROR in pastix: the PaStiX library is not linked\n",
                stderr: "",
              }
            : { ran: true, exitCode: 0, stdout: "4.15.0\n", stderr: "" },
      }),
    )
    // Installers ship SPOOLES only until PaStiX's licence with CalculiX is clarified.
    expect(byId(checks, "ccx")).toMatchObject({
      status: "warn",
      message: expect.stringMatching(
        /has SPOOLES but not PaStiX, the faster direct solver\. Installers leave PaStiX out until its licence with CalculiX is clarified\.$/,
      ),
      fix: "PaStiX is available when you build from source: scripts/setup-tools.sh --with-pastix (macOS and Linux), then set LOADPATH_CCX=.tools/ccx-pastix/bin/ccx.",
    })
  })

  it("fails a study folder it cannot write", async () => {
    const env = healthy()
    chmodSync(env.workDir, 0o555)
    try {
      const check = byId(await runDoctor(env), "study-folder")
      expect(check).toMatchObject({ status: "fail", fix: expect.stringContaining("--workdir") })
    } finally {
      chmodSync(env.workDir, 0o755)
    }
  })

  it("fails a token file others can read, and warns about one whose process is gone", async () => {
    const env = healthy()
    const [dir] = env.tokenDirs
    if (dir === undefined) throw new Error("no token dir")
    writeToken(dir, 7878, process.pid, 0o644)
    writeToken(dir, 9000, 999_999_999)
    const checks = await runDoctor(env)
    expect(byId(checks, "agent-token:7878")).toMatchObject({
      status: "fail",
      fix: expect.stringContaining("chmod 600"),
    })
    expect(byId(checks, "agent-token:9000")).toMatchObject({
      status: "warn",
      fix: expect.stringContaining("Delete"),
    })
  })

  it("on Windows, judges a token file by its ACL and fixes it with icacls, not chmod", async () => {
    const env = healthy()
    const [dir] = env.tokenDirs
    if (dir === undefined) throw new Error("no token dir")
    const file = writeToken(dir, 7878, process.pid, 0o666)
    const acl = (entries: readonly string[]) =>
      osFor("win32", {
        env: { USERNAME: "ada", USERDOMAIN: "DESK" },
        run: () => ({
          status: 0,
          output: `${file} ${entries.join("\n  ")}\n\nSuccessfully processed 1 files`,
        }),
      })
    const open = await runDoctor({ ...env, os: acl(["BUILTIN\\Users:(I)(RX)", "DESK\\ada:(F)"]) })
    expect(byId(open, "agent-token:7878")).toMatchObject({
      status: "fail",
      fix: `icacls "${file}" /inheritance:r /grant:r "DESK\\ada:F"`,
    })
    const closed = await runDoctor({ ...env, os: acl(["DESK\\ada:(F)"]) })
    expect(byId(closed, "agent-token:7878").status).toBe("pass")
  })

  it("fails an MCP client config whose binary is gone, and warns when none is set up", async () => {
    const env = healthy()
    writeFileSync(
      join(env.machine.home, ".cursor.json.unused"),
      "{}", // unrelated files are ignored
    )
    mkdirSync(join(env.machine.home, ".cursor"))
    writeFileSync(
      join(env.machine.home, ".cursor", "mcp.json"),
      JSON.stringify({
        mcpServers: { loadpath: { command: "/nowhere/node", args: ["/nowhere/cli.js", "mcp"] } },
      }),
    )
    const checks = await runDoctor(env)
    expect(byId(checks, "mcp:cursor")).toMatchObject({
      status: "fail",
      fix: expect.stringContaining("loadpath mcp setup cursor"),
    })

    const bare = healthy()
    const none = await runDoctor({
      ...bare,
      machine: { ...bare.machine, home: temp("loadpath-doctor-empty-") },
    })
    expect(byId(none, "mcp")).toMatchObject({
      status: "warn",
      fix: expect.stringContaining("loadpath mcp setup"),
    })
  })

  it("reads Codex's TOML config", async () => {
    const env = healthy()
    mkdirSync(join(env.machine.home, ".codex"))
    writeFileSync(
      join(env.machine.home, ".codex", "config.toml"),
      `[mcp_servers.loadpath]\ncommand = "${join(env.machine.env["PATH"] ?? "", "loadpath")}"\nargs = ["mcp"]\n`,
    )
    expect(byId(await runDoctor(env), "mcp:codex").status).toBe("pass")
  })

  it("warns of a bare command that a client opened from the Dock could not find", async () => {
    const env = healthy()
    for (const dir of [".codex", ".gemini"]) mkdirSync(join(env.machine.home, dir))
    writeFileSync(
      join(env.machine.home, ".codex", "config.toml"),
      '[mcp_servers.loadpath]\ncommand = "loadpath"\nargs = ["mcp"]\n',
    )
    const entry = { mcpServers: { loadpath: { command: "loadpath", args: ["mcp"] } } }
    writeFileSync(join(env.machine.home, ".gemini", "settings.json"), JSON.stringify(entry))
    const checks = await runDoctor(env)
    expect(byId(checks, "mcp:codex")).toMatchObject({
      status: "warn",
      message: expect.stringContaining("Dock"),
      fix: expect.stringContaining("loadpath mcp setup codex"),
    })
    // Only ever started from a terminal, which has the PATH.
    expect(byId(checks, "mcp:gemini").status).toBe("pass")
  })

  it("warns when no server is running, and fails one that does not answer", async () => {
    const env = healthy()
    const quiet = await runDoctor({ ...env, tokenDirs: [temp("loadpath-doctor-tokens-")] })
    expect(byId(quiet, "server")).toMatchObject({
      status: "warn",
      fix: expect.stringContaining("loadpath serve"),
    })
    const deaf = await runDoctor({ ...env, health: async () => null })
    expect(byId(deaf, "server")).toMatchObject({ status: "fail" })
  })

  it("fails a server of another protocol with both versions and which connector to run", async () => {
    const app = { version: "0.0.1", protocol: RPC_PROTOCOL - 1, connector: "/Apps/L/cli/loadpath" }
    const checks = await runDoctor(
      healthy({ hello: async () => acceptApp(app, { version: "0.1.3", protocol: RPC_PROTOCOL }) }),
    )
    expect(byId(checks, "server")).toMatchObject({
      status: "fail",
      message: `The Loadpath app is 0.0.1 (protocol ${RPC_PROTOCOL - 1}) and this connector is 0.1.3 (protocol ${RPC_PROTOCOL}).`,
      fix: expect.stringContaining("/Apps/L/cli/loadpath mcp"),
    })
    expect(doctorExit(checks)).toBe(1)
  })

  it("says when the desktop app has an update ready, so an agent can tell the user", async () => {
    const ready = await runDoctor(
      healthy({
        health: async () => ({
          update: {
            running: "0.1.0",
            update: { state: "ready", version: "0.2.0", asked: null },
          },
        }),
      }),
    )
    expect(byId(ready, "server")).toMatchObject({ status: "pass" })
    expect(byId(ready, "server").message).toContain(
      "Update ready: Loadpath 0.2.0 (running 0.1.0). It installs when the user restarts or quits Loadpath",
    )
    const current = await runDoctor(
      healthy({
        health: async () => ({
          update: { running: "0.1.0", update: { state: "idle", checkedAt: null } },
        }),
      }),
    )
    expect(byId(current, "server").message).not.toContain("Update")
  })

  it("fails an agent port where a Loadpath listens without a token, with the fix", async () => {
    const env = healthy({
      tokenDirs: [temp("loadpath-doctor-tokens-")],
      lookUpToken: async () =>
        Result.fail(
          new AgentTokenMissing({
            message:
              "Loadpath (PID 94894) is listening on 127.0.0.1:7878 as a Loadpath agent server, but its token is in none of …",
            fix: "In Loadpath, choose Reconnect Agents.",
          }),
        ),
    })
    const checks = await runDoctor(env)
    expect(byId(checks, "agent-port:7878")).toMatchObject({
      status: "fail",
      message: expect.stringContaining("PID 94894"),
      fix: "In Loadpath, choose Reconnect Agents.",
    })
    // Not also "No Loadpath server is running": one is, and the check above says what is wrong.
    expect(checks.map((c) => c.id)).not.toContain("server")
    expect(doctorExit(checks)).toBe(1)
  })

  it("warns, and does not fail, when only the way without a file is closed", async () => {
    const checks = await runDoctor(
      healthy({ backupProblem: async () => "/u/.loadpath/ipc/7878.sock does not answer" }),
    )
    expect(byId(checks, "agent-port:7878")).toMatchObject({
      status: "warn",
      message: expect.stringContaining("/u/.loadpath/ipc/7878.sock does not answer"),
    })
    expect(doctorExit(checks)).toBe(0)
  })

  it("warns when agents get the token from the socket only, the file being gone", async () => {
    const checks = await runDoctor(
      healthy({
        lookUpToken: async () =>
          Result.succeed({ token: "t", from: "/u/.loadpath/ipc/7878.sock", via: "endpoint" }),
      }),
    )
    expect(byId(checks, "agent-port:7878")).toMatchObject({
      status: "warn",
      message: expect.stringContaining("/u/.loadpath/ipc/7878.sock"),
      fix: expect.stringContaining("Reconnect Agents"),
    })
  })

  it("--json prints one document and exits non-zero exactly when a check fails", async () => {
    const home = temp("loadpath-doctor-cli-")
    // A port nothing listens on, so the run never probes an app this machine may be running.
    const free = createServer()
    await new Promise<void>((resolve) => free.listen(0, "127.0.0.1", resolve))
    const address = free.address()
    if (address === null || typeof address === "string") throw new Error("not on a TCP port")
    const { port } = address
    await new Promise((resolve) => free.close(resolve))
    const result = spawnSync(
      process.execPath,
      [BIN, "doctor", "--json", "--workdir", home, "--port", String(port)],
      {
        encoding: "utf8",
        env: {
          PATH: process.env["PATH"] ?? "",
          HOME: home,
          LOADPATH_HOME: join(home, ".loadpath"),
        },
        timeout: 60_000,
      },
    )
    const report = Schema.decodeSync(
      Schema.fromJsonString(
        Schema.Struct({
          ok: Schema.Boolean,
          checks: Schema.Array(
            Schema.Struct({ id: Schema.String, status: Schema.Literals(["pass", "warn", "fail"]) }),
          ),
        }),
      ),
    )(result.stdout)
    expect(report.checks.map((c) => c.id)).toContain("node")
    expect(report.ok).toBe(!report.checks.some((c) => c.status === "fail"))
    expect(result.status).toBe(report.ok ? 0 : 1)
  }, 90_000)
})
