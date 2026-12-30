import { type ChildProcess, spawn } from "node:child_process"
import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import {
  type RpcMethod,
  type RpcResult,
  commandClient,
  decodeRpcResult,
  outcomeOf,
} from "@loadpath/contracts"
import { tempDir } from "@loadpath/temp/testing"
import { Result, Schema } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"

/*
 * Autosave survives a crash: `loadpath serve --projects` is killed outright (SIGKILL, no chance to
 * flush anything) right after a change was answered, and the next launch lists the project and
 * opens it with that change, because a change is on disk before its reply. The servers keep their
 * scratch folders in a temp folder of the test's own: a killed one cannot remove its own.
 */

const BIN = join(import.meta.dirname, "..", "bin", "loadpath.js")
const PART = join(import.meta.dirname, "..", "..", "..", "examples", "l-bracket.step")

const isolatedEnv = (home: string, tmp: string): NodeJS.ProcessEnv => ({
  ...process.env,
  TMPDIR: tmp,
  HOME: home,
  LOADPATH_HOME: join(home, ".loadpath"),
  XDG_CONFIG_HOME: join(home, ".config"),
  APPDATA: join(home, "AppData"),
  LOADPATH_TOKEN: "",
})

const running: ChildProcess[] = []
afterEach(() => {
  for (const proc of running.splice(0)) proc.kill("SIGKILL")
})

const readToken = Schema.decodeSync(Schema.fromJsonString(Schema.Struct({ token: Schema.String })))

/** A JSON-RPC frame from the server: a reply carries the id it answers. */
const readFrame = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({ id: Schema.optional(Schema.Finite), result: Schema.optional(Schema.Unknown) }),
  ),
)

/** The session scratch folders in `tmp`. */
const scratch = (tmp: string) => readdirSync(tmp).filter((n) => n.startsWith("loadpath-session-"))

const serve = async (home: string, tmp: string, projects: string) => {
  const proc = spawn(
    process.execPath,
    [BIN, "serve", "--port", "0", "--workdir", projects, "--projects"],
    { env: isolatedEnv(home, tmp), stdio: ["ignore", "ignore", "pipe"] },
  )
  running.push(proc)
  let stderr = ""
  proc.stderr?.on("data", (chunk: Buffer) => {
    stderr += String(chunk)
  })
  const listening = /ws:\/\/127\.0\.0\.1:(\d+)\//
  await vi.waitFor(() => expect(stderr).toMatch(listening), { timeout: 90_000, interval: 50 })
  const port = Number(listening.exec(stderr)?.[1])
  const { token } = readToken(readFileSync(join(home, ".loadpath", `agent-token-${port}`), "utf8"))
  const socket = new WebSocket(`ws://127.0.0.1:${port}/?token=${token}`)
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve)
    socket.addEventListener("error", reject)
  })
  const pending = new Map<number, (result: unknown) => void>()
  socket.addEventListener("message", (e) => {
    const m = readFrame(String(e.data))
    if (m.id !== undefined) pending.get(m.id)?.(m.result)
  })
  let next = 1
  const call = <M extends RpcMethod>(method: M, params?: unknown): Promise<RpcResult<M>> =>
    new Promise<unknown>((done) => {
      const id = next++
      pending.set(id, done)
      socket.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }))
    }).then((result) => Result.getOrThrow(decodeRpcResult(method, result)))
  const client = commandClient(
    async (command, author) => outcomeOf(await call("execute", { command, author })),
    { kind: "agent", name: "Claude" },
  )
  const snapshot = () => call("snapshot")
  const kill = async (signal: "SIGKILL" | "SIGTERM") => {
    const exited = new Promise((done) => proc.once("exit", done))
    proc.kill(signal)
    await exited
  }
  return { run: client.run, snapshot, kill }
}

describe("autosave", () => {
  it("keeps the last change when the server is killed mid-edit", async () => {
    const home = tempDir("loadpath-crash-")
    const tmp = tempDir("loadpath-crash-tmp-")
    const projects = join(home, "Projects")
    const first = await serve(home, tmp, projects)
    const made = Result.getOrThrow(await first.run({ cmd: "project.create", step: PART }))
    Result.getOrThrow(await first.run({ cmd: "material.assign", material: "al-6061-t6" }))
    Result.getOrThrow(await first.run({ cmd: "mesh.set", size: "fine" }))
    await first.kill("SIGKILL")
    const crashed = scratch(tmp)
    expect(crashed).toHaveLength(1)

    const second = await serve(home, tmp, projects)
    const listed = Result.getOrThrow(await second.run({ cmd: "project.list" }))
    expect(listed.projects.map((p) => [p.name, p.state])).toEqual([["l-bracket", "ok"]])
    Result.getOrThrow(await second.run({ cmd: "project.open", path: made.path }))
    const snap = await second.snapshot()
    expect(snap.file).toBe(made.path)
    expect(snap.material?.id).toBe("al-6061-t6")
    expect(snap.mesh.size).toBe("fine")
    // The next launch clears what the crashed one left, and one that is stopped removes its own.
    await vi.waitFor(() => expect(scratch(tmp)).not.toContain(crashed[0]), { timeout: 30_000 })
    await second.kill("SIGTERM")
    expect(scratch(tmp)).toEqual([])
  }, 300_000)
})
