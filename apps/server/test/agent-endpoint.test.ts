import { chmodSync, existsSync, mkdirSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { connect } from "node:net"
import { dirname, join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { currentOs } from "@loadpath/tools"
import { afterEach, describe, expect, it } from "vitest"
import { askAgentToken, serveAgentToken } from "../src/index.ts"

/*
 * The second way to the agent token: a Unix socket in a folder only the user may enter. It needs
 * no file, so a token file that went missing does not lock agents out.
 */

// Short folders: a Unix socket path must fit in 103 bytes on macOS.
const dir = () => tempDir("loadpath-ep-")
const os = currentOs()
const entry = (port: number) => ({ port, token: `token-${port}`, pid: process.pid })

const closers: (() => Promise<void>)[] = []
afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()))
})

const serve = async (at: string, port: number) => {
  const served = await serveAgentToken(at, entry(port), os)
  closers.push(served.close)
  return served
}

/** What a raw client gets back after sending `request` (nothing sent when null). */
const raw = (path: string, request: string | null, waitMs = 300) =>
  new Promise<string>((resolve) => {
    let got = ""
    const socket = connect(path, () => {
      if (request !== null) socket.write(request)
    })
    socket.on("data", (chunk) => (got += String(chunk)))
    socket.on("close", () => resolve(got))
    socket.on("error", () => resolve(got))
    setTimeout(() => {
      socket.destroy()
      resolve(got)
    }, waitMs)
  })

describe("the agent token endpoint", () => {
  it("hands the token to a client that asks for its port", async () => {
    const at = dir()
    const served = await serve(at, 7878)
    expect(served.where).toBe(join(at, "ipc", "7878.sock"))
    expect(await askAgentToken(at, 7878, os)).toEqual(entry(7878))
  })

  it("lives in a folder only the user may enter, tightening one made loose", async () => {
    const at = dir()
    mkdirSync(join(at, "ipc"), { mode: 0o755 })
    chmodSync(join(at, "ipc"), 0o755)
    const served = await serve(at, 7878)
    expect(statSync(join(at, "ipc")).mode & 0o777).toBe(0o700)
    expect(statSync(served.where).mode & 0o077).toBe(0)
  })

  it("says nothing until asked, and nothing for another port", async () => {
    const at = dir()
    const served = await serve(at, 7878)
    expect(await raw(served.where, null)).toBe("")
    expect(await raw(served.where, '{"port":7979}\n')).toBe("")
    expect(await raw(served.where, "not json\n")).toBe("")
    expect(JSON.parse(await raw(served.where, '{"port":7878}\n'))).toEqual(entry(7878))
  })

  it("replaces a socket file a crashed server left behind", async () => {
    const at = dir()
    mkdirSync(join(at, "ipc"), { mode: 0o700 })
    writeFileSync(join(at, "ipc", "7878.sock"), "stale")
    await serve(at, 7878)
    expect(await askAgentToken(at, 7878, os)).toEqual(entry(7878))
  })

  it("answers for a folder whose path is too long for a socket", async () => {
    const at = join(dir(), "a home folder on a network drive".repeat(4))
    const served = await serve(at, 7878)
    expect(Buffer.byteLength(served.where)).toBeLessThanOrEqual(103)
    expect(statSync(dirname(served.where)).mode & 0o777).toBe(0o700)
    expect(await askAgentToken(at, 7878, os)).toEqual(entry(7878))
    await served.close()
    closers.length = 0
    expect(existsSync(dirname(served.where))).toBe(false)
  })

  it("refuses a socket folder that is a link to somewhere else", async () => {
    const at = dir()
    const elsewhere = dir()
    symlinkSync(elsewhere, join(at, "ipc"))
    await expect(serve(at, 7878)).rejects.toThrow(/not a folder/)
    expect(existsSync(join(elsewhere, "7878.sock"))).toBe(false)
  })

  it("is gone when the server closes, and asking then finds nothing", async () => {
    const at = dir()
    const served = await serveAgentToken(at, entry(7878), os)
    await served.close()
    expect(existsSync(served.where)).toBe(false)
    expect(await askAgentToken(at, 7878, os)).toBeNull()
    expect(await askAgentToken(join(at, "missing"), 7878, os)).toBeNull()
  })
})
