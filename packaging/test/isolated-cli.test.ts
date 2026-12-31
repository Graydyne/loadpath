import { execFile } from "node:child_process"
import { chmodSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { join } from "node:path"
import { AGENT_PORT } from "@loadpath/contracts/desktop"
import { tempDir } from "@loadpath/temp/testing"
import { describe, expect, it } from "vitest"
import { DEB_TEST } from "../src/container.ts"
import {
  type CliCall,
  PERSONS_PORT,
  freePort,
  ownFolders,
  ownPort,
  repoCli,
  testCopy,
} from "../src/isolated-cli.ts"
import { openApp } from "../src/open-app.ts"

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

/**
 * How the packaging scripts may start a program. Any of them could be a Loadpath, and one started
 * without --test-copy listens on the person's port, or asks who does. So each program is either one
 * of these by name, or an expression reviewed here; an app starts through testCopy only.
 */
const OTHER_PROGRAMS =
  /^"(arch|bash|bun|codesign|cp|defaults|docker|dpkg-deb|git|hdiutil|launchctl|micromamba|node|powershell|ps|readlink|sh|strip|unzip|wine|wineboot|wineserver|\/usr\/bin\/plutil|7z)"$/
const REVIEWED: Readonly<Record<string, readonly string[]>> = {
  "build.ts": ["join(out, layout.python)"],
  "bundle-inputs.ts": ["process.execPath"],
  // The one place an app starts: with a TestCopy's file, or xvfb-run and that file.
  "open-app.ts": ["file"],
  // The CLI's own `open the app` (openApp) and the system's tools, by name.
  "os.ts": ["file"],
  "release-all.ts": ["process.execPath"],
  // `run` itself; the AppImage unpacks itself and does not start (--appimage-extract).
  "release.ts": ["command", "join(INSTALLERS_DIR, image)"],
  "rpath.ts": ["fix.tool"],
  // A CommandLine: loadpath, from cliArgs.
  "smoke.ts": ["file"],
  // The build's own commands, a TestCopy's file, and its `run` of a folder.
  "update-test.ts": ["command", "copy.file", "realpathSync(dir)"],
  // A CommandLine, and the bundled ccx, gmsh and Python.
  "verify.ts": [
    "file",
    "tool(manifest.tools.ccx)",
    "tool(manifest.tools.gmsh)",
    "tool(manifest.tools.python)",
  ],
}

/** The first argument of every call that starts a program in `text`. */
const programs = (text: string): readonly string[] =>
  [
    ...text.matchAll(
      /(?<![\w.])(?:spawn|spawnSync|exec|execSync|execFile|execFileSync|fork|run)\(\s*((?:[^,()]|\([^()]*\))+)/g,
    ),
  ].map((m) => (m[1] ?? "").trim())

const unreviewed = (name: string, text: string): readonly string[] =>
  programs(text).filter((p) => !OTHER_PROGRAMS.test(p) && REVIEWED[name]?.includes(p) !== true)

describe("a packaged app opened by the packaging scripts", () => {
  // packaging/brand only draws artwork.
  const sources = ["src", "electron"].flatMap((dir) => {
    const folder = join(import.meta.dirname, "..", dir)
    return readdirSync(folder)
      .filter((name) => /\.m?[jt]s$/.test(name))
      .map((name) => ({ name, text: readFileSync(join(folder, name), "utf8") }))
  })

  it("starts only as a test copy, on a port of its own", () => {
    const found = sources.flatMap(({ name, text }) =>
      unreviewed(name, text).map((p) => `${name}: ${p}`),
    )
    expect(found, "start a Loadpath with testCopy (isolated-cli.ts)").toEqual([])
    // A copy's file without its arguments is the app as a person starts it.
    const uses = sources.flatMap(({ text }) => text.match(/copy\.file\b.*/g) ?? [])
    expect(uses.length).toBeGreaterThan(0)
    for (const use of uses) expect(use).toContain("copy.args")
  })

  it("is caught however else a script starts one", () => {
    for (const planted of [
      `run(join(mounted, "Contents", "MacOS", "Loadpath"), [], { env })`,
      `spawn(executable(app), [], { env })`,
      `spawnSync("xvfb-run", ["-a", app])`,
      `execFileSync(\n  "open", ["-a", "Loadpath"])`,
      `spawn("/Applications/Loadpath.app/Contents/MacOS/Loadpath")`,
    ])
      expect(unreviewed("release.ts", planted), planted).toHaveLength(1)
  })

  it("starts as a test copy in the clean Debian too", () => {
    const starts = DEB_TEST.split("\n").filter((line) => line.includes("xvfb-run"))
    expect(starts).toHaveLength(1)
    for (const line of starts) expect(line).toMatch(/Loadpath\.AppImage --test-copy=(?!7878)\d+ /)
  })
})

/** An app that does what `body` says, given its port and folders as a test copy gets them. */
const fakeApp = (body: string): string => {
  const file = join(tempDir(), "app.mjs")
  writeFileSync(
    file,
    `#!${process.execPath}
import { writeFileSync } from "node:fs"
import { createServer } from "node:http"
const port = Number(process.argv.find((a) => a.startsWith("--test-copy=")).split("=")[1])
const draw = () => writeFileSync(process.env.LOADPATH_SCREENSHOT, "png")
const keep = (token) => writeFileSync(process.env.LOADPATH_USER_DATA + "/agent-token-" + port, JSON.stringify({ port, token, pid: process.pid }))
const serve = (token) => createServer((q, r) => {
  const ok = q.headers.authorization === "Bearer " + token
  r.writeHead(ok ? 200 : 401).end(JSON.stringify({ ok }))
}).listen(port, "127.0.0.1")
${body}
`,
  )
  chmodSync(file, 0o755)
  return file
}

const open = async (body: string) => {
  const checks = await openApp(testCopy(fakeApp(body), tempDir(), await freePort(), process.env), {
    timeoutMs: 5_000,
  })
  return Object.fromEntries(checks.map((c) => [c.name, c.ok]))
}

describe("opening a test copy", () => {
  const quit = "setTimeout(() => process.exit(0), 1500)"

  it("passes when it draws its window and answers agents that have its token", async () => {
    expect(await open(`serve("t"); keep("t"); draw(); ${quit}`)).toEqual({
      window: true,
      "agent server": true,
    })
  })

  it("fails without an agent server, or with a token that does not open it", async () => {
    const failed = { window: true, "agent server": false }
    expect(await open(`draw(); ${quit}`)).toEqual(failed)
    expect(await open(`serve("t"); keep("other"); draw(); ${quit}`)).toEqual(failed)
  })

  it("fails when no window is drawn, and ends an app that never quits", async () => {
    expect(await open(`serve("t"); keep("t")`)).toEqual({ window: false, "agent server": true })
  }, 20_000)
})
