import { existsSync, mkdtempSync, statSync } from "node:fs"
import { readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { osFor } from "@loadpath/tools"
import { describe, expect, it } from "vitest"
import {
  desktopTokenDir,
  newToken,
  readAgentToken,
  removeAgentToken,
  writeAgentToken,
} from "../src/index.ts"

const dir = () => mkdtempSync(join(tmpdir(), "loadpath-token-"))

describe("the agent token file", () => {
  it("is readable and writable by the user only", async () => {
    const at = join(dir(), "nested")
    const path = await writeAgentToken(at, { port: 7878, token: newToken() })
    expect(path).toBe(join(at, "agent-token-7878"))
    expect(statSync(path).mode & 0o777).toBe(0o600)
    expect(statSync(at).mode & 0o077).toBe(0)
  })

  it("on Windows, gets an ACL for the user alone (icacls) before it takes its name", async () => {
    const at = dir()
    const calls: string[][] = []
    const windows = osFor("win32", {
      env: { USERNAME: "ada", USERDOMAIN: "DESK" },
      run: (file, args) => {
        calls.push([file, ...args, existsSync(join(at, "agent-token-7878")) ? "named" : "temp"])
        return { status: 0, output: "" }
      },
    })
    await writeAgentToken(at, { port: 7878, token: newToken() }, windows)
    expect(calls).toEqual([
      [
        "icacls",
        join(at, `agent-token-7878.${process.pid}.tmp`),
        "/inheritance:r",
        "/grant:r",
        "DESK\\ada:F",
        "temp",
      ],
    ])
  })

  it("is not written when the ACL cannot be set", async () => {
    const at = dir()
    const denied = osFor("win32", {
      env: { USERNAME: "ada" },
      run: () => ({ status: 5, output: "Access is denied." }),
    })
    await expect(writeAgentToken(at, { port: 7878, token: "t" }, denied)).rejects.toThrow(
      /Access is denied/,
    )
    expect(await readAgentToken([at], 7878)).toBeNull()
  })

  it("is found by port, newest first, across the CLI's and the app's folders", async () => {
    const [cli, app] = [dir(), dir()]
    await writeAgentToken(cli, { port: 7878, token: "old" })
    await new Promise((r) => setTimeout(r, 20))
    await writeAgentToken(app, { port: 7878, token: "new" })
    await writeAgentToken(cli, { port: 7979, token: "other server" })
    expect((await readAgentToken([cli, app], 7878))?.token).toBe("new")
    expect((await readAgentToken([cli, app], 7979))?.token).toBe("other server")
    expect(await readAgentToken([cli, app], 9000)).toBeNull()
    expect(await readAgentToken([join(cli, "missing")], 7878)).toBeNull()
  })

  it("without a port, is the newest one whose server is still running", async () => {
    const at = dir()
    await writeAgentToken(at, { port: 7878, token: "running" })
    await new Promise((r) => setTimeout(r, 20))
    // A server that crashed left its file behind; its process is gone.
    const dead = { port: 7979, token: "crashed", pid: 2 ** 22 + 1 }
    await writeFile(join(at, "agent-token-7979"), JSON.stringify(dead), { mode: 0o600 })
    expect(await readAgentToken([at])).toEqual({ port: 7878, token: "running", pid: process.pid })
    expect(await readAgentToken([join(at, "missing")])).toBeNull()
  })

  it("is removed only by the server that wrote it", async () => {
    const at = dir()
    await writeAgentToken(at, { port: 7878, token: "mine" })
    await removeAgentToken(at, 7878, "someone else's")
    expect(JSON.parse(await readFile(join(at, "agent-token-7878"), "utf8"))).toEqual({
      port: 7878,
      token: "mine",
      pid: process.pid,
    })
    await removeAgentToken(at, 7878, "mine")
    expect(await readAgentToken([at], 7878)).toBeNull()
  })

  it("names the desktop app's folder from LOADPATH_USER_DATA when it is set (tests, portable runs)", () => {
    expect(desktopTokenDir(osFor("darwin"), { LOADPATH_USER_DATA: "/tmp/ud" }, "/Users/u")).toBe(
      "/tmp/ud",
    )
  })

  it("names the desktop app's folder per platform", () => {
    expect(desktopTokenDir(osFor("darwin"), {}, "/Users/u")).toBe(
      "/Users/u/Library/Application Support/Loadpath",
    )
    expect(desktopTokenDir(osFor("linux"), {}, "/home/u")).toBe("/home/u/.config/Loadpath")
    const windows = osFor("win32")
    expect(
      desktopTokenDir(windows, { APPDATA: "C:\\Users\\u\\AppData\\Roaming" }, "C:\\Users\\u"),
    ).toBe("C:\\Users\\u\\AppData\\Roaming\\Loadpath")
    expect(desktopTokenDir(windows, {}, "C:\\Users\\u")).toBe(
      "C:\\Users\\u\\AppData\\Roaming\\Loadpath",
    )
  })
})
