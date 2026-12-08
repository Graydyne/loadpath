import { existsSync, readFileSync, readdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { OWNER_FILE } from "@loadpath/temp"
import { tempDir } from "@loadpath/temp/testing"
import { describe, expect, it } from "vitest"
import { createSession, createWorkspace } from "../src/index.ts"
import { example, ok } from "./helpers.ts"

/*
 * A session's scratch folder (meshes, solver decks) is this process's, in the OS temp folder: it
 * goes when the session ends, and while it lives it names this process as its owner, so a start
 * after a crash can tell it from a live session's.
 */

/** The session scratch folders in the temp folder that this process owns. */
const mine = (): string[] =>
  readdirSync(tmpdir())
    .filter((name) => name.startsWith("loadpath-session-"))
    .map((name) => join(tmpdir(), name))
    .filter((dir) => {
      try {
        return readFileSync(join(dir, OWNER_FILE), "utf8").trim() === String(process.pid)
      } catch {
        return false
      }
    })

describe("a session's scratch folder", () => {
  it("is made for the session, owned by this process, and removed when it closes", async () => {
    const before = mine()
    const session = createSession({ workDir: tempDir() })
    const made = mine().filter((dir) => !before.includes(dir))
    expect(made).toHaveLength(1)
    const [scratch] = made
    await ok(session, { cmd: "geometry.import", path: example("cantilever") })
    await session.close()
    expect(existsSync(scratch ?? "")).toBe(false)
    expect(mine()).toEqual(before)
  })

  it("is one folder for all of a workspace's tabs, open or closed, removed when it closes", async () => {
    const before = mine()
    const workspace = createWorkspace({ workDir: tempDir() })
    const person = { kind: "human", name: "Maya" } as const
    // The first part takes the place of the blank tab the workspace starts with; the second gets its own.
    await workspace.execute({ cmd: "tab.open", path: example("cantilever") }, person)
    const opened = await workspace.execute({ cmd: "tab.open", path: example("hook") }, person)
    expect(opened.ok).toBe(true)
    expect(workspace.sessions()).toHaveLength(2)
    const second = workspace.tabs().shown.id
    const closed = await workspace.execute({ cmd: "tab.close", tab: second, discard: true }, person)
    expect(closed.ok).toBe(true)
    expect(mine().filter((dir) => !before.includes(dir))).toHaveLength(1)
    await workspace.close()
    expect(mine()).toEqual(before)
  })

  it("is the host's own folder when the host gives one, and left to the host", async () => {
    const scratchDir = tempDir()
    const before = mine()
    const session = createSession({ workDir: tempDir(), scratchDir })
    expect(mine()).toEqual(before)
    await session.close()
    expect(existsSync(scratchDir)).toBe(true)
  })
})
