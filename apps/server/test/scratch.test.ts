import { existsSync, readFileSync, readdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { SessionEvent } from "@loadpath/contracts"
import { OWNER_FILE } from "@loadpath/temp"
import { tempDir } from "@loadpath/temp/testing"
import { toolChildren } from "@loadpath/tools/testing"
import { describe, expect, it } from "vitest"
import { createSession, createWorkspace, folderTrash } from "../src/index.ts"
import { example, maya, ok } from "./helpers.ts"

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

  it("goes when the session closes in the middle of a solve, which stops first", async () => {
    const before = mine()
    const session = createSession({ workDir: tempDir() })
    const [scratch] = mine().filter((dir) => !before.includes(dir))
    const events: SessionEvent[] = []
    session.subscribe((e) => events.push(e))
    await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
    await ok(session, {
      cmd: "study.apply",
      commands: [
        { cmd: "material.assign", material: "al-6061-t6" },
        { cmd: "support.add", kind: "fixed", target: { query: { kind: "hole", normal: "+Z" } } },
        { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
        { cmd: "mesh.set", size: "1.5 mm" },
      ],
    })
    const run = session.execute({ cmd: "study.run" }, maya)
    while (!events.some((e) => e.type === "run.progress" && e.progress.stage === "solving"))
      await new Promise((r) => setTimeout(r, 5))
    await session.close()
    expect(toolChildren()).toEqual([])
    expect(existsSync(scratch ?? "")).toBe(false)
    expect(await run).toMatchObject({ ok: false, error: { code: "RunCancelled" } })
    expect(mine()).toEqual(before)
  }, 300_000)

  it("goes when the session closes while a part is still importing", async () => {
    const before = mine()
    const session = createSession({ workDir: tempDir() })
    const [scratch] = mine().filter((dir) => !before.includes(dir))
    const importing = session.execute({ cmd: "geometry.import", path: example("hook") }, maya)
    await session.close()
    expect(existsSync(scratch ?? "")).toBe(false)
    await importing
    // Nothing the import did after the close makes the folder again.
    expect(existsSync(scratch ?? "")).toBe(false)
  }, 300_000)

  it("goes when a workspace closes while it draws the projects list's pictures", async () => {
    const folder = tempDir()
    const projects = { trash: folderTrash(tempDir()) }
    const maker = createWorkspace({ workDir: folder, projects })
    await maker.execute({ cmd: "project.create", step: example("l-bracket") }, maya)
    await maker.execute({ cmd: "project.create", step: example("hook") }, maya)
    await maker.close()
    const before = mine()
    const workspace = createWorkspace({ workDir: folder, projects })
    const [scratch] = mine().filter((dir) => !before.includes(dir))
    // Listing asks for pictures of the studies no tab has open, drawn in the background.
    await workspace.execute({ cmd: "project.list" }, maya)
    await workspace.close()
    await workspace.thumbnails?.idle()
    expect(existsSync(scratch ?? "")).toBe(false)
  }, 300_000)

  it("is the host's own folder when the host gives one, and left to the host", async () => {
    const scratchDir = tempDir()
    const before = mine()
    const session = createSession({ workDir: tempDir(), scratchDir })
    expect(mine()).toEqual(before)
    await session.close()
    expect(existsSync(scratchDir)).toBe(true)
  })
})
