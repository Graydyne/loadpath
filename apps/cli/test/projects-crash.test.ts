import { type ChildProcess, spawn } from "node:child_process"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { ProjectMade, ProjectsView, StudySnapshot } from "@loadpath/contracts"
import { tempDir } from "@loadpath/temp/testing"
import { afterEach, describe, expect, it, vi } from "vitest"

/*
 * Autosave survives a crash: `loadpath serve --projects` is killed outright (SIGKILL, no chance to
 * flush anything) right after a change was answered, and the next launch lists the project and
 * opens it with that change, because a change is on disk before its reply.
 */

const BIN = join(import.meta.dirname, "..", "bin", "loadpath.js")
const PART = join(import.meta.dirname, "..", "..", "..", "examples", "l-bracket.step")

const isolatedEnv = (home: string): NodeJS.ProcessEnv => ({
  ...process.env,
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

const serve = async (home: string, projects: string) => {
  const proc = spawn(
    process.execPath,
    [BIN, "serve", "--port", "0", "--workdir", projects, "--projects"],
    { env: isolatedEnv(home), stdio: ["ignore", "ignore", "pipe"] },
  )
  running.push(proc)
  let stderr = ""
  proc.stderr?.on("data", (chunk: Buffer) => {
    stderr += String(chunk)
  })
  const listening = /ws:\/\/127\.0\.0\.1:(\d+)\//
  await vi.waitFor(() => expect(stderr).toMatch(listening), { timeout: 30_000, interval: 50 })
  const port = Number(listening.exec(stderr)?.[1])
  const { token } = JSON.parse(
    readFileSync(join(home, ".loadpath", `agent-token-${port}`), "utf8"),
  ) as { token: string }
  const socket = new WebSocket(`ws://127.0.0.1:${port}/?token=${token}`)
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve)
    socket.addEventListener("error", reject)
  })
  const pending = new Map<number, (result: unknown) => void>()
  socket.addEventListener("message", (e) => {
    const m = JSON.parse(String(e.data)) as { id?: number; result?: unknown }
    if (m.id !== undefined) pending.get(m.id)?.(m.result)
  })
  let next = 1
  const call = (method: string, params?: unknown) =>
    new Promise<unknown>((done) => {
      const id = next++
      pending.set(id, done)
      socket.send(JSON.stringify({ jsonrpc: "2.0", id, method, params }))
    })
  const execute = async (command: unknown): Promise<unknown> => {
    const author = { kind: "human", name: "Maya" }
    const reply = (await call("execute", { command, author })) as {
      ok: boolean
      value?: unknown
      error?: { message: string }
    }
    if (!reply.ok) throw new Error(`${JSON.stringify(command)}: ${reply.error?.message}`)
    return reply.value
  }
  const snapshot = async () => (await call("snapshot")) as StudySnapshot
  const kill = async () => {
    const exited = new Promise((done) => proc.once("exit", done))
    proc.kill("SIGKILL")
    await exited
  }
  return { execute, snapshot, kill }
}

describe("autosave", () => {
  it("keeps the last change when the server is killed mid-edit", async () => {
    const home = tempDir("loadpath-crash-")
    const projects = join(home, "Projects")
    const first = await serve(home, projects)
    const made = (await first.execute({ cmd: "project.create", step: PART })) as ProjectMade
    await first.execute({ cmd: "material.assign", material: "al-6061-t6" })
    await first.execute({ cmd: "mesh.set", size: "fine" })
    await first.kill()

    const second = await serve(home, projects)
    const listed = (await second.execute({ cmd: "project.list" })) as ProjectsView
    expect(listed.projects.map((p) => [p.name, p.state])).toEqual([["l-bracket", "ok"]])
    await second.execute({ cmd: "project.open", path: made.path })
    const snap = await second.snapshot()
    expect(snap.file).toBe(made.path)
    expect(snap.material?.id).toBe("al-6061-t6")
    expect(snap.mesh.size).toBe("fine")
    await second.kill()
  }, 120_000)
})
