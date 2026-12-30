import { execFile } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { createServer } from "node:net"
import { join } from "node:path"
import { AGENT_PORT } from "@loadpath/contracts/desktop"
import { tempDir } from "@loadpath/temp/testing"
import { describe, expect, it } from "vitest"
import {
  type CliCall,
  PERSONS_PORT,
  freePort,
  ownFolders,
  ownPort,
  repoCli,
} from "../src/isolated-cli.ts"

// The release checks run on a computer where the person's own Loadpath is open. Its smoke test once
// asked that app's port what it was: `doctor` does so whatever --headless says.

/** Notes each port a process connects to, and refuses the person's: no failing test reaches it. */
const recorder = (log: string) =>
  `data:text/javascript,${encodeURIComponent(`
  import { appendFileSync } from "node:fs"
  import net from "node:net"
  const connect = net.Socket.prototype.connect
  net.Socket.prototype.connect = function (...args) {
    const [first] = args.flat()
    const port = Number(typeof first === "object" && first !== null ? first.port : first)
    if (Number.isInteger(port) && port > 0) appendFileSync(${JSON.stringify(log)}, port + "\\n")
    if (port === ${AGENT_PORT}) {
      this.destroy(new Error("a test tried to reach the person's Loadpath"))
      return this
    }
    return connect.apply(this, args)
  }
`)}`

/** The ports the CLI connects to for one command line, in folders of its own. */
const portsReached = async (file: string, args: readonly string[]): Promise<readonly number[]> => {
  const root = tempDir()
  const log = join(root, "ports")
  const env = ownFolders(root, process.env)
  // On its own: the test run's LOADPATH_HEADLESS or CI would hide a command that lacks the flag.
  delete env["LOADPATH_HEADLESS"]
  delete env["CI"]
  // Its exit code does not matter: there is no study to run. Its stdin ends at once, as mcp needs.
  await new Promise((done) => {
    const options = {
      cwd: root,
      env: { ...env, NODE_OPTIONS: `--import ${recorder(log)}` },
      timeout: 90_000,
    }
    execFile(file, args, options, done).stdin?.end()
  })
  return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map(Number) : []
}

describe("a command of the release checks", () => {
  it("knows the port of the person's app", () => {
    expect(PERSONS_PORT).toBe(AGENT_PORT)
  })

  it("never reaches the person's app, whichever command it is", async () => {
    const port = await freePort()
    const study = join(tempDir(), "none.loadpath.json")
    const calls: { readonly [K in CliCall["command"]]: CliCall & { readonly command: K } } = {
      "--version": { command: "--version" },
      doctor: { command: "doctor", port, args: ["--json"] },
      run: { command: "run", args: [study, "--json"] },
      report: { command: "report", args: [study, "--out", `${study}.html`] },
      mcp: { command: "mcp", args: [] },
    }
    const reached = Object.fromEntries(
      await Promise.all(
        Object.values(calls).map(async (call) => {
          const { file, args } = repoCli(call)
          return [call.command, [...new Set(await portsReached(file, args))]] as const
        }),
      ),
    )
    // doctor reaching its own port shows that the recorder sees a connection.
    expect(reached).toEqual({ "--version": [], doctor: [port], run: [], report: [], mcp: [] })
  }, 120_000)

  it("starts the CLI in no other way", () => {
    for (const name of ["smoke.ts", "verify.ts"]) {
      const text = readFileSync(join(import.meta.dirname, "..", "src", name), "utf8")
      expect(text, name).not.toMatch(/loadpath\.js"|"--headless"|"doctor", "/)
    }
  })

  it("refuses the person's port and one in use", async () => {
    expect(await ownPort(AGENT_PORT)).toBeNull()
    const server = createServer()
    const port = await new Promise<number>((done) =>
      server.listen(0, "127.0.0.1", () => {
        const address = server.address()
        done(typeof address === "object" && address !== null ? address.port : 0)
      }),
    )
    expect(await ownPort(port)).toBeNull()
    await new Promise((done) => server.close(done))
    expect(await ownPort(port)).toBe(port)
  })
})

describe("an app of the release checks", () => {
  it("has folders of its own, and none of the person's from the shell", () => {
    const root = tempDir()
    const env = ownFolders(root, {
      PATH: "/usr/bin",
      HOME: "/Users/person",
      CLAUDE_CONFIG_DIR: "/Users/person/.claude",
      CODEX_HOME: "/Users/person/.codex",
      XDG_CONFIG_HOME: "/Users/person/.config",
      LOADPATH_HOME: "/Users/person/.loadpath",
    })
    expect(env["PATH"]).toBe("/usr/bin")
    expect(Object.values(env).filter((v) => v?.startsWith("/Users/person"))).toEqual([])
    for (const name of ["HOME", "LOADPATH_HOME", "LOADPATH_USER_DATA", "LOADPATH_STUDY_DIR"])
      expect(existsSync(env[name] ?? "") && env[name]?.startsWith(root), name).toBe(true)
  })
})
