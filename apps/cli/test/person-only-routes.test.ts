import { spawn } from "node:child_process"
import { copyFileSync, existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import {
  HUMAN_ONLY_COMMANDS,
  type HumanOnlyCommandName,
  commandSpec,
  decodeCommand,
} from "@loadpath/contracts"
import { createMcpServer, sessionBackend } from "@loadpath/mcp"
import { createSession, createWorkspace, publishAgentToken, startServer } from "@loadpath/server"
import { tempDir, whenDone } from "@loadpath/temp/testing"
import { Client, InMemoryTransport } from "@modelcontextprotocol/client"
import { Result, Schema } from "effect"
import { describe, expect, it, vi } from "vitest"

/*
 * What only a person may do, tried through every route that is not the app's window: the agent port
 * with any author a client can claim, the command line in the app and without it, `loadpath serve`
 * and MCP. Each command of HUMAN_ONLY_COMMANDS is refused on each, so a new one is covered the day
 * it is added. Who acts is decided by how they are connected, never by what they say.
 */

const BIN = join(import.meta.dirname, "..", "bin", "loadpath.js")
const PART = join(import.meta.dirname, "..", "..", "..", "examples", "l-bracket.step")
const TOKEN = "agent-token"
const maya = { kind: "human", name: "Maya" } as const

/** Setup that leaves a proposal waiting, for the commands that answer one. */
const PROPOSE = [
  { cmd: "geometry.import", path: "Bracket.step" },
  {
    cmd: "study.apply",
    propose: true,
    commands: [{ cmd: "material.assign", material: "al-6061-t6" }],
  },
]

/** The catalog's own example of each command, so none is refused for being malformed. */
const attempt = (cmd: HumanOnlyCommandName): object => {
  const example = commandSpec(cmd).examples[0]
  if (example === undefined) throw new Error(`${cmd} has no example`)
  return example
}

/** Everything a client on a socket might say it is. */
const CLAIMS: readonly unknown[] = [
  { kind: "human", name: "You" },
  { kind: "human", name: "Maya" },
  { kind: "agent", name: "Claude" },
  { kind: "script", name: "Maya" },
  { kind: "person", name: "Maya" },
  { name: "Maya" },
  "human",
  null,
]

const Refusal = Schema.Struct({
  ok: Schema.Literal(false),
  error: Schema.Struct({ code: Schema.String, message: Schema.String, fix: Schema.String }),
})
const Frame = Schema.Struct({ result: Schema.Unknown })
const Failed = Schema.fromJsonString(
  Schema.Struct({ failed: Schema.Struct({ index: Schema.Finite, error: Refusal.fields.error }) }),
)

/** Refused for who sent it, never for something else that happened to be wrong. */
const expectRefused = (reply: unknown, why: string) => {
  const refusal = Schema.decodeUnknownOption(Refusal)(reply)
  expect(refusal._tag, `${why}: ${JSON.stringify(reply)?.slice(0, 300)}`).toBe("Some")
  if (refusal._tag !== "Some") return
  const { code, message } = refusal.value.error
  if (code !== "InvalidAuthor") expect(message, why).toMatch(/^Only a person can /)
}

const request = (command: object, author: unknown) => ({
  jsonrpc: "2.0",
  id: 1,
  method: "execute",
  params: { command, author },
})

/** A raw socket to a server, sending whatever it is given; replies in the order they come. */
const socketTo = async (url: string, token: string) => {
  const socket = new WebSocket(`${url}?token=${token}`)
  whenDone(() => socket.close())
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener("open", () => resolve())
    socket.addEventListener("error", () => reject(new Error("refused")))
  })
  const send = (frame: unknown) =>
    new Promise<unknown>((resolve) => {
      socket.addEventListener("message", (e) => resolve(JSON.parse(String(e.data))), { once: true })
      socket.send(JSON.stringify(frame))
    })
  return {
    execute: async (command: object, author: unknown) =>
      Schema.decodeUnknownSync(Frame)(await send(request(command, author))).result,
    /** The same command inside a JSON-RPC batch. */
    batched: async (command: object, author: unknown) =>
      Schema.decodeUnknownSync(Schema.Tuple([Frame]))(await send([request(command, author)]))[0]
        .result,
  }
}

/**
 * The app: its tabs and agent server in this process, a proposal waiting and a project saved under
 * the name project.delete's example has.
 */
const openApp = async () => {
  const home = tempDir("loadpath-app-")
  const projects = join(home, "Projects")
  const work = tempDir("loadpath-work-")
  copyFileSync(PART, join(work, "Bracket.step"))
  const trash = vi.fn(() => Promise.resolve(Result.succeed(undefined)))
  const workspace = createWorkspace({ workDir: projects, projects: { trash } })
  whenDone(workspace.close)
  const server = await startServer({
    workspace,
    port: 0,
    token: TOKEN,
    connector: null,
    actsAs: "agent",
  })
  whenDone(() => server.close())
  const published = await publishAgentToken({
    dir: join(home, ".loadpath"),
    port: server.port,
    token: TOKEN,
    onProblem: () => undefined,
    onRepair: () => undefined,
  })
  whenDone(published.close)
  const [importPart, propose] = PROPOSE
  await workspace.execute({ ...importPart, path: join(work, "Bracket.step") }, maya)
  await workspace.execute(propose, { kind: "agent", name: "Claude" })
  const studies = () => readdirSync(projects).filter((f) => f.endsWith(".loadpath.json"))
  const state = () => {
    const { proposal, agents, history, standards } = workspace.shown().snapshot()
    return { proposal: proposal?.status, paused: agents.paused, history, standards, on: studies() }
  }
  const before = state()
  expect(before).toMatchObject({ proposal: { state: "pending" }, paused: false })
  expect(before.on).toEqual(["Bracket.loadpath.json"])
  const unchanged = () => {
    expect(state()).toEqual(before)
    expect(trash).not.toHaveBeenCalled()
  }
  return { server, home, work, unchanged }
}

const cli = async (home: string, args: readonly string[]) => {
  const { LOADPATH_HEADLESS: _h, CI: _ci, CLAUDECODE: _c, ...rest } = process.env
  const proc = spawn(process.execPath, [BIN, ...args], {
    cwd: home,
    env: {
      ...rest,
      HOME: home,
      LOADPATH_HOME: join(home, ".loadpath"),
      LOADPATH_USER_DATA: join(home, "ud"),
      LOADPATH_TOKEN: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  })
  let stdout = ""
  proc.stdout.on("data", (d: Buffer) => (stdout += String(d)))
  proc.stderr.resume()
  const code = await new Promise<number | null>((done) => proc.once("close", done))
  return { code, stdout }
}

describe.each(HUMAN_ONLY_COMMANDS)("%s", (cmd) => {
  it("is refused on the agent port, whoever the client says it is", async () => {
    const app = await openApp()
    const socket = await socketTo(app.server.url, TOKEN)
    for (const claim of CLAIMS) {
      expectRefused(await socket.execute(attempt(cmd), claim), JSON.stringify(claim))
      expectRefused(await socket.batched(attempt(cmd), claim), `batched ${JSON.stringify(claim)}`)
    }
    app.unchanged()
  })

  it.each([[], ["--headless"]])(
    "is refused to the command line, whatever name it gives (run %s)",
    async (...flags) => {
      const app = await openApp()
      const script = join(app.work, "approve.json")
      writeFileSync(script, JSON.stringify([...PROPOSE, attempt(cmd)]))
      const ran = await cli(app.home, ["run", script, "--author", "Maya", ...flags])
      expect(ran.code).toBe(1)
      const { failed } = Schema.decodeSync(Failed)(ran.stdout)
      expect(failed.index).toBe(PROPOSE.length)
      expectRefused({ ok: false, error: failed.error }, "command line")
      expect(failed.error.fix).toContain("Loadpath window")
      app.unchanged()
    },
  )

  it("is refused to an agent over MCP, alone or inside a batch or a sweep", async () => {
    const workDir = tempDir("loadpath-work-")
    const session = createSession({ workDir })
    whenDone(session.close)
    const backend = sessionBackend(session, workDir, { reason: "flag", why: "a test" })
    const server = createMcpServer({ backend, waitMs: 5_000, version: "0.0.0-test" })
    const client = new Client({ name: "test-client", version: "1.0.0" })
    const [clientEnd, serverEnd] = InMemoryTransport.createLinkedPair()
    await server.connect(serverEnd)
    await client.connect(clientEnd)
    whenDone(() => client.close())
    const applied = await client.callTool({
      name: "study_apply",
      arguments: { commands: [attempt(cmd)] },
    })
    expect(applied.isError).toBe(true)
    // No command carries another but study.apply, and it takes none of these.
    expect(Result.isFailure(decodeCommand({ cmd: "study.apply", commands: [attempt(cmd)] }))).toBe(
      true,
    )
    expect(
      Result.isFailure(
        decodeCommand({ cmd: "study.sweep", parameter: attempt(cmd), values: ["1 N"] }),
      ),
    ).toBe(true)
    // The author the MCP server gives every call.
    expectRefused(await session.execute(attempt(cmd), { kind: "agent", name: "x" }), "MCP author")
  })
})

describe("loadpath serve", () => {
  it("refuses every one of them to whoever holds its agent token", async () => {
    const home = tempDir("loadpath-bridge-")
    const proc = spawn(process.execPath, [BIN, "serve", "--port", "0", "--workdir", home], {
      env: { ...process.env, HOME: home, LOADPATH_HOME: join(home, ".loadpath") },
      stdio: ["ignore", "ignore", "pipe"],
    })
    const exited = new Promise((done) => proc.once("exit", done))
    whenDone(async () => {
      proc.kill("SIGTERM")
      await exited
    })
    let stderr = ""
    proc.stderr.on("data", (d: Buffer) => (stderr += String(d)))
    const listening = /ws:\/\/127\.0\.0\.1:(\d+)\//
    await vi.waitFor(() => expect(stderr).toMatch(listening), { timeout: 30_000, interval: 50 })
    const [url = "", port] = listening.exec(stderr) ?? []
    const file = join(home, ".loadpath", `agent-token-${port}`)
    await vi.waitFor(() => expect(existsSync(file)).toBe(true), { timeout: 5_000 })
    const { token } = Schema.decodeSync(
      Schema.fromJsonString(Schema.Struct({ token: Schema.String })),
    )(readFileSync(file, "utf8"))
    const socket = await socketTo(url, token)
    for (const cmd of HUMAN_ONLY_COMMANDS)
      for (const claim of CLAIMS)
        expectRefused(await socket.execute(attempt(cmd), claim), `${cmd} ${JSON.stringify(claim)}`)
  })
})
