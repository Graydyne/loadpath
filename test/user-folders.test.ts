import { mkdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, relative } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { describe, expect, it } from "vitest"
import { cliTokenDir, desktopTokenDir } from "../apps/server/src/agent-token.ts"
import { auditUserFolders, readUserFolders, realUserFolders } from "./user-folders.ts"

/*
 * The guard on the real Loadpath folders: every test runs with its folders in a temp folder, and
 * the run fails if the real ones changed in a way no running server explains.
 */

const inside = (root: string, path: string) => !relative(root, path).startsWith("..")

describe("the folders tests use", () => {
  it("are temp folders, in this worker and in what it starts, never the real ones", () => {
    const root = process.env["LOADPATH_TEST_FOLDERS"] ?? ""
    expect(root).not.toBe("")
    expect(inside(tmpdir(), root)).toBe(true)
    for (const dir of [cliTokenDir(), desktopTokenDir()]) {
      expect(inside(root, dir)).toBe(true)
      expect(realUserFolders()).not.toContain(dir)
    }
  })
})

const alive = (pid: number) => pid === 100
const folder = () => tempDir("loadpath-audit-")
const token = (dir: string, port: number, pid: number, value = "t") =>
  writeFileSync(join(dir, `agent-token-${port}`), JSON.stringify({ port, token: value, pid }))

describe("auditing the real folders", () => {
  it("flags a token file a finished test process left", () => {
    const dir = folder()
    const before = readUserFolders([dir])
    token(dir, 7878, 200)
    expect(auditUserFolders(before, readUserFolders([dir]), alive)).toEqual([
      `${join(dir, "agent-token-7878")} was written during the tests by process 200, now gone.`,
    ])
  })

  it("flags a running server's token file removed or written over by someone else", () => {
    const dir = folder()
    token(dir, 7878, 100)
    token(dir, 7879, 100)
    const before = readUserFolders([dir])
    writeFileSync(join(dir, "agent-token-7878"), "")
    token(dir, 7879, 300)
    const after = new Map(readUserFolders([dir]))
    after.delete(join(dir, "agent-token-7878"))
    expect(auditUserFolders(before, after, alive)).toEqual([
      `${join(dir, "agent-token-7878")}, of running process 100, was removed during the tests.`,
      `${join(dir, "agent-token-7879")}, of running process 100, was overwritten during the tests by process 300.`,
    ])
  })

  it("flags a leftover socket, but not a running server's own new files or its new token", () => {
    const dir = folder()
    token(dir, 7878, 100, "old")
    const before = readUserFolders([dir])
    // The user's app reconnected agents and a `loadpath serve` started, both running.
    token(dir, 7878, 100, "new")
    token(dir, 7890, 100)
    mkdirSync(join(dir, "ipc"))
    writeFileSync(join(dir, "ipc", "7890.sock"), "")
    writeFileSync(join(dir, "ipc", "9999.sock"), "")
    expect(auditUserFolders(before, readUserFolders([dir]), alive)).toEqual([
      `${join(dir, "ipc", "9999.sock")} was left during the tests, with no running server's token beside it.`,
    ])
  })
})
