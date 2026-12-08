import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs"
import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import { isRecord } from "@loadpath/contracts"
import { tempDir } from "@loadpath/temp/testing"
import { currentOs } from "@loadpath/tools"
import { afterEach, describe, expect, it } from "vitest"
import {
  type PublishedToken,
  agentTokenPlaces,
  askAgentToken,
  findAgentToken,
  publishAgentToken,
  serveAgentToken,
} from "../src/index.ts"

/*
 * A running server keeps its token where agents look: the file is rewritten when it goes missing
 * or changes, the socket answers without any file, and every failure is said, never swallowed.
 */

const os = currentOs()
const dir = () => tempDir("loadpath-keep-")
const fileOf = (at: string, port: number) => join(at, `agent-token-${port}`)
const tokenIn = (path: string): unknown => JSON.parse(readFileSync(path, "utf8"))

const published: PublishedToken[] = []
const loose: string[] = []
afterEach(async () => {
  for (const at of loose.splice(0)) chmodSync(at, 0o700)
  await Promise.all(published.splice(0).map((p) => p.close()))
})

const eventually = async (check: () => boolean, ms = 3000) => {
  const until = Date.now() + ms
  while (!check()) {
    if (Date.now() > until) throw new Error("timed out")
    await new Promise((r) => setTimeout(r, 20))
  }
}

const publish = async (at: string, checkEveryMs: number) => {
  const problems: (string | null)[] = []
  const lockedOut: boolean[] = []
  const repairs: string[] = []
  const p = await publishAgentToken({
    dir: at,
    port: 7878,
    token: "secret",
    os,
    checkEveryMs,
    onProblem: (problem) => {
      problems.push(problem?.message ?? null)
      if (problem !== null) lockedOut.push(problem.lockedOut)
    },
    onRepair: (what) => repairs.push(what),
  })
  published.push(p)
  return { p, problems, repairs, lockedOut }
}

describe("a published agent token", () => {
  it("is in the file and at the socket while the server runs, and gone after", async () => {
    const at = dir()
    const { p, problems } = await publish(at, 60_000)
    const entry = { port: 7878, token: "secret", pid: process.pid }
    expect(tokenIn(fileOf(at, 7878))).toEqual(entry)
    expect(await askAgentToken(at, 7878, os)).toEqual(entry)
    expect(problems).toEqual([])
    await p.close()
    expect(existsSync(fileOf(at, 7878))).toBe(false)
    expect(await askAgentToken(at, 7878, os)).toBeNull()
  })

  it("comes back at once when the file is deleted (the folder is watched)", async () => {
    const at = dir()
    const { repairs } = await publish(at, 60_000)
    // macOS's FSEvents watch misses changes in its first moments; the periodic check covers those.
    await new Promise((r) => setTimeout(r, 200))
    rmSync(fileOf(at, 7878))
    await eventually(() => existsSync(fileOf(at, 7878)))
    expect(tokenIn(fileOf(at, 7878))).toMatchObject({ token: "secret" })
    expect(repairs).toEqual([`${fileOf(at, 7878)} was missing; wrote it again.`])
  })

  it("is written again when the file holds another token, on the next check", async () => {
    const at = dir()
    const { repairs } = await publish(at, 50)
    await writeFile(fileOf(at, 7878), JSON.stringify({ port: 7878, token: "other", pid: 1 }))
    await eventually(() => {
      const entry = tokenIn(fileOf(at, 7878))
      return isRecord(entry) && entry["token"] === "secret"
    })
    expect(repairs).toContain(`${fileOf(at, 7878)} held another token; wrote it again.`)
  })

  it("says the file cannot be written, that the socket still works, and when it is fixed", async () => {
    const at = dir()
    mkdirSync(join(at, "ipc"), { mode: 0o700 })
    chmodSync(at, 0o500)
    loose.push(at)
    const { problems, lockedOut } = await publish(at, 50)
    expect(lockedOut).toEqual([false])
    expect(problems).toEqual([
      expect.stringMatching(
        new RegExp(
          `^Could not write the agent token file ${fileOf(at, 7878)}: .*EACCES.*\\. Agents still get the token from ${join(at, "ipc", "7878.sock")}\\.$`,
        ),
      ),
    ])
    expect(await askAgentToken(at, 7878, os)).toMatchObject({ token: "secret" })
    chmodSync(at, 0o700)
    await eventually(() => problems.at(-1) === null)
    expect(tokenIn(fileOf(at, 7878))).toMatchObject({ token: "secret" })
  })

  it("says agents cannot get the token when neither the file nor the socket works", async () => {
    const at = dir()
    chmodSync(at, 0o500)
    loose.push(at)
    const { p, problems, lockedOut } = await publish(at, 60_000)
    expect(problems).toEqual([expect.stringMatching(/^Agents cannot get the token: /)])
    expect(lockedOut).toEqual([true])
    expect(p.problem()).toMatchObject({ lockedOut: true })
  })

  it("is not written again after close", async () => {
    const at = dir()
    const { p } = await publish(at, 20)
    await p.close()
    await new Promise((r) => setTimeout(r, 100))
    expect(existsSync(fileOf(at, 7878))).toBe(false)
  })
})

describe("finding an agent token", () => {
  it("reads the file first, then asks the socket, and lists every place it looked", async () => {
    const [cli, app] = [dir(), dir()]
    await publish(app, 60_000)
    expect(await findAgentToken([cli, app], 7878, os)).toEqual({
      entry: { port: 7878, token: "secret", pid: process.pid },
      from: fileOf(app, 7878),
      via: "file",
    })
    rmSync(fileOf(app, 7878))
    // The keeper may already have written it back; either way the token is found.
    const found = await findAgentToken([cli, app], 7878, os)
    expect(found?.entry.token).toBe("secret")
    expect(await findAgentToken([cli], 7878, os)).toBeNull()
    expect(agentTokenPlaces([cli, app], 7878, os)).toEqual([
      fileOf(cli, 7878),
      fileOf(app, 7878),
      join(cli, "ipc", "7878.sock"),
      join(app, "ipc", "7878.sock"),
    ])
  })

  it("finds the token through the socket alone", async () => {
    const at = dir()
    const { p } = await publish(at, 60_000)
    // Stop the keeper from repairing the file, but keep a socket answering.
    await p.close()
    published.splice(published.indexOf(p), 1)
    const served = await serveAgentToken(at, { port: 7878, token: "socket only", pid: 1 }, os)
    try {
      expect(existsSync(fileOf(at, 7878))).toBe(false)
      expect(await findAgentToken([at], 7878, os)).toEqual({
        entry: { port: 7878, token: "socket only", pid: 1 },
        from: join(at, "ipc", "7878.sock"),
        via: "endpoint",
      })
    } finally {
      await served.close()
    }
  })
})
