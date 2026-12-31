import { type ChildProcess, spawn } from "node:child_process"
import { copyFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { type CommandJson, type TabsView, tabsInOrder } from "@loadpath/contracts"
import { createWorkspace, publishAgentToken, startServer } from "@loadpath/server"
import { tempDir, whenDone } from "@loadpath/temp/testing"
import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import { WebSocketServer } from "ws"

/*
 * `loadpath run` and the other commands that solve, with the app open: the work shows in a tab of
 * its own, the tab in front is never touched, and the command's output, exit code and files are
 * what they are without the app. The app here is its workspace and agent server, in this process,
 * under folders of the test's own.
 */

const BIN = join(import.meta.dirname, "..", "bin", "loadpath.js")
const PART = join(import.meta.dirname, "..", "..", "..", "examples", "l-bracket.step")
const maya = { kind: "human", name: "Maya" } as const

interface Ran {
  readonly code: number | null
  readonly stdout: string
  readonly stderr: string
}

const Document = Schema.Struct({
  ok: Schema.Boolean,
  ranIn: Schema.optional(
    Schema.Struct({
      place: Schema.String,
      reason: Schema.optional(Schema.String),
      tab: Schema.optional(Schema.String),
      note: Schema.String,
    }),
  ),
  error: Schema.optional(
    Schema.Struct({ code: Schema.String, message: Schema.String, fix: Schema.String }),
  ),
  saved: Schema.optional(Schema.NullOr(Schema.String)),
  assertions: Schema.optional(Schema.Array(Schema.Struct({ ok: Schema.Boolean }))),
  summary: Schema.optional(Schema.Unknown),
  steps: Schema.optional(Schema.Array(Schema.Unknown)),
  failed: Schema.optional(
    Schema.Struct({ error: Schema.Struct({ code: Schema.String, message: Schema.String }) }),
  ),
})
const document = (ran: Ran) => {
  try {
    return Schema.decodeSync(Schema.fromJsonString(Document))(ran.stdout)
  } catch {
    throw new Error(`no document: ${ran.stdout}\n${ran.stderr}`)
  }
}

const SETUP: readonly CommandJson[] = [
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "support.add", kind: "fixed", target: { query: { kind: "hole", normal: "+Z" } } },
  { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
  { cmd: "mesh.set", size: "coarse" },
  { cmd: "study.set", targetSafetyFactor: 2 },
]

const openApp = async () => {
  const home = tempDir("loadpath-app-")
  const projects = join(home, "Projects")
  const work = tempDir("loadpath-work-")
  copyFileSync(PART, join(work, "part.step"))
  const workspace = createWorkspace({ workDir: projects, projects: {} })
  whenDone(workspace.close)
  const token = "app-token"
  const server = await startServer({
    workspace,
    port: 0,
    token,
    connector: "/App/cli/loadpath",
    actsAs: "agent",
  })
  whenDone(() => server.close())
  const published = await publishAgentToken({
    dir: join(home, ".loadpath"),
    port: server.port,
    token,
    onProblem: () => undefined,
    onRepair: () => undefined,
  })
  whenDone(published.close)

  const env = (): NodeJS.ProcessEnv => {
    const { LOADPATH_HEADLESS: _, CI: _ci, CLAUDECODE: _c, ...rest } = process.env
    return {
      ...rest,
      HOME: home,
      LOADPATH_HOME: join(home, ".loadpath"),
      LOADPATH_USER_DATA: join(home, "ud"),
      LOADPATH_TOKEN: "",
    }
  }
  const start = (args: readonly string[], more: NodeJS.ProcessEnv = {}) => {
    const proc: ChildProcess = spawn(process.execPath, [BIN, ...args], {
      cwd: home,
      env: { ...env(), ...more },
      stdio: ["ignore", "pipe", "pipe"],
    })
    let stdout = ""
    let stderr = ""
    proc.stdout?.on("data", (d: Buffer) => (stdout += String(d)))
    proc.stderr?.on("data", (d: Buffer) => (stderr += String(d)))
    const ended = new Promise<Ran>((done) =>
      proc.once("close", (code) => done({ code, stdout, stderr })),
    )
    return { proc, ended }
  }
  const script = (name: string, commands: readonly object[]) => {
    const file = join(work, name)
    writeFileSync(file, JSON.stringify(commands))
    return file
  }
  return {
    workspace,
    projects,
    work,
    start,
    loadpath: (...args: string[]) => start(args).ended,
    script,
    person: (command: object) => workspace.execute(command, maya),
  }
}

const titles = (view: TabsView) => tabsInOrder(view).map((t) => t.title)
const IMPORT: CommandJson = { cmd: "geometry.import", path: "part.step" }
const studies = (dir: string) =>
  existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".loadpath.json")) : []

describe("loadpath run with the app open", () => {
  it("shows the run in its own tab, leaving the person's tab in front and unchanged", async () => {
    const app = await openApp()
    await app.person({ cmd: "study.set", name: "Maya's bracket" })
    const mine = app.workspace.shown().snapshot()
    const file = app.script("variant.json", [IMPORT, ...SETUP, { cmd: "study.run" }])
    const out = join(tempDir("loadpath-out-"), "variant.loadpath.json")

    const ran = await app.loadpath("run", file, "--out", out, "--assert", "sf>=0.1")
    const doc = document(ran)
    expect(ran.code).toBe(0)
    expect(doc).toMatchObject({
      ok: true,
      saved: out,
      assertions: [{ ok: true }],
      ranIn: { place: "app", tab: "variant" },
    })
    expect(doc.steps).toHaveLength(SETUP.length + 2)
    expect(ran.stderr).toContain("loadpath: solving")
    expect(existsSync(out)).toBe(true)

    expect(app.workspace.shown().snapshot()).toEqual(mine)
    expect(titles(app.workspace.tabs())).toEqual(["Maya's bracket", "variant"])
    const [, tab] = app.workspace.sessions()
    expect(tab?.snapshot().results).not.toBeNull()
    expect(tab?.snapshot().history.at(-1)?.author).toEqual({ kind: "script", name: "command line" })
    // Nothing of it lands in the person's projects.
    expect(studies(app.projects)).toEqual([])

    // Run again, asserting what does not hold: the same tab, and the exit code of a failed assert.
    const again = await app.loadpath("run", file, "--out", out, "--assert", "sf>=1000")
    expect(again.code).toBe(3)
    expect(titles(app.workspace.tabs())).toEqual(["Maya's bracket", "variant"])

    // The other commands that solve go there too, and `check` says that it does not.
    const picture = join(app.work, "out.png")
    const drawn = await app.loadpath("render", out, "--field", "vonMises", "--out", picture)
    expect(document(drawn).ranIn).toMatchObject({ place: "app", tab: "variant" })
    // In the tab of the script that saved the study, not in one more.
    expect(titles(app.workspace.tabs())).toEqual(["Maya's bracket", "variant"])
    expect(readFileSync(picture).subarray(1, 4).toString()).toBe("PNG")
    const page = join(tempDir("loadpath-report-"), "r.html")
    expect((await app.loadpath("report", out, "--out", page)).code).toBe(0)
    expect(existsSync(page)).toBe(true)
    const checked = document(await app.loadpath("check", out))
    expect(checked.ranIn).toMatchObject({ place: "headless", reason: "command" })
    expect(app.workspace.shown().snapshot()).toEqual(mine)
  }, 300_000)

  it("stays out of the app with --headless and in CI, and says why", async () => {
    const app = await openApp()
    const file = app.script("a.json", [IMPORT])
    const flag = document(await app.loadpath("run", file, "--headless")).ranIn
    expect(flag).toMatchObject({ place: "headless", reason: "flag" })
    expect(flag?.note).toBe(
      "Ran without the Loadpath app (--headless was given), so nothing shows there. To see it, save the study with --out and open that file in Loadpath.",
    )
    const ci = document(await app.start(["run", file], { CI: "true" }).ended).ranIn
    expect(ci).toMatchObject({ place: "headless", reason: "ci" })
    const human = await app.loadpath("run", file, "--headless", "--human")
    expect(human.stdout).toContain("Ran without the Loadpath app")
    expect(titles(app.workspace.tabs())).toEqual(["Untitled study"])
  }, 120_000)

  it("does nothing while the person has paused agents, and says so", async () => {
    const app = await openApp()
    await app.person({ cmd: "agents.pause", paused: true })
    const ran = await app.loadpath("run", app.script("a.json", [IMPORT]))
    expect(ran.code).toBe(1)
    expect(document(ran).error?.code).toBe("AgentsPaused")
    expect(titles(app.workspace.tabs())).toEqual(["Untitled study"])
  }, 60_000)

  it("fails at a write outside the script's folders, in plain words", async () => {
    const app = await openApp()
    const elsewhere = join(tempDir("loadpath-elsewhere-"), "a.loadpath.json")
    const file = app.script("a.json", [IMPORT, { cmd: "study.save", path: elsewhere }])
    const ran = await app.loadpath("run", file)
    expect(ran.code).toBe(1)
    expect(document(ran).failed?.error.code).toBe("PathOutsideStudy")
  }, 60_000)

  it("cancels the run in the app on Ctrl-C", async () => {
    const app = await openApp()
    const file = app.script("slow.json", [
      IMPORT,
      ...SETUP,
      { cmd: "mesh.set", size: "1.2 mm" },
      { cmd: "study.run" },
    ])
    const { proc, ended } = app.start(["run", file])
    const kind = await new Promise<string>((done) => {
      app.workspace.subscribe((e) => {
        if (e.type === "run.progress") proc.kill("SIGINT")
        if (e.type === "job.ended" && e.kind === "run") done(e.outcome)
      })
    })
    expect(kind).toBe("cancelled")
    await ended
    expect(app.workspace.sessions()[1]?.snapshot().run.state).toBe("idle")
  }, 120_000)
})

describe("the app of another version", () => {
  it("is never passed over for a headless run: the command says how to match", async () => {
    const home = tempDir("loadpath-other-")
    const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 })
    whenDone(() => new Promise<void>((done) => wss.close(() => done())))
    await new Promise((done) => wss.once("listening", done))
    wss.on("connection", (socket) =>
      socket.on("message", () =>
        socket.send(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: { version: "0.0.1", protocol: 1, connector: "/App/cli/loadpath" },
          }),
        ),
      ),
    )
    const address = wss.address()
    const port = address !== null && typeof address === "object" ? address.port : 0
    const published = await publishAgentToken({
      dir: join(home, ".loadpath"),
      port,
      token: "t",
      onProblem: () => undefined,
      onRepair: () => undefined,
    })
    whenDone(published.close)
    const file = join(home, "a.json")
    writeFileSync(file, JSON.stringify([IMPORT]))
    const { LOADPATH_HEADLESS: _, CI: _ci, ...rest } = process.env
    const proc = spawn(process.execPath, [BIN, "run", file], {
      env: {
        ...rest,
        HOME: home,
        LOADPATH_HOME: join(home, ".loadpath"),
        LOADPATH_USER_DATA: join(home, "ud"),
      },
    })
    let stdout = ""
    proc.stdout.on("data", (d: Buffer) => (stdout += String(d)))
    const code = await new Promise<number | null>((done) => proc.once("close", done))
    expect(code).toBe(1)
    const { error } = document({ code, stdout, stderr: "" })
    expect(error?.code).toBe("AppVersionMismatch")
    expect(error?.fix).toContain("`/App/cli/loadpath run`")
    expect(error?.fix).toContain("--headless")
  }, 60_000)
})
