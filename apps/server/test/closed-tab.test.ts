import { copyFileSync, existsSync, readFileSync, statSync } from "node:fs"
import { dirname, join } from "node:path"
import type { SessionEvent } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { folderTrash } from "../src/index.ts"
import { EXAMPLES, maya, ok, tempDir, testWorkspace } from "./helpers.ts"

/*
 * A closed tab's session ends with it: it stops following its part's file, runs nothing and
 * writes nothing, so a project reopened in another tab has one owner.
 */

const THIN = join(EXAMPLES, "rematch", "plate-with-hole--same.step")
const THICK = join(EXAMPLES, "rematch", "plate-with-hole--thicker.step")
const FOLLOW = { settleMs: 50, checkMs: 200 }

const SETUP = [
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "support.add", kind: "fixed", target: "face.-X" },
  { cmd: "load.add", kind: "force", target: "face.+X", value: "20 kN", direction: "+X" },
  { cmd: "mesh.set", size: "5 mm" },
]

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const until = async (ready: () => boolean): Promise<void> => {
  const end = Date.now() + 60_000
  while (!ready()) {
    if (Date.now() > end) throw new Error("Still waiting after 60 s.")
    await sleep(25)
  }
}

describe("a closed tab", () => {
  it("stops following its part, runs nothing and never autosaves", async () => {
    const downloads = tempDir()
    const part = join(downloads, "plate.step")
    copyFileSync(THIN, part)
    const workspace = testWorkspace({
      workDir: tempDir(),
      follow: FOLLOW,
      projects: { trash: folderTrash(tempDir()) },
    })
    const opened = await workspace.execute({ cmd: "tab.open", path: part }, maya)
    expect(opened.ok).toBe(true)
    const session = workspace.shown()
    const events: SessionEvent[] = []
    session.subscribe((e) => events.push(e))
    await ok(session, { cmd: "study.apply", commands: SETUP })
    await ok(session, { cmd: "study.follow", autoRerun: true })
    const watching = () => session.snapshot().follow?.watching ?? null
    await until(() => watching() !== null)
    // Autosave gave the part a home: the study file, with the part copied in beside it.
    const study = session.snapshot().file ?? ""
    const followed = join(dirname(study), watching() ?? "")
    expect(existsSync(study) && existsSync(followed)).toBe(true)
    const saved = readFileSync(study, "utf8")
    const savedAt = statSync(study).mtimeMs

    const closed = await workspace.execute(
      { cmd: "tab.close", tab: workspace.tabs().shown.id, discard: true },
      maya,
    )
    expect(closed.ok).toBe(true)
    const heard = events.length

    // The CAD tool exports the part again, after the tab is gone.
    copyFileSync(THICK, followed)
    await sleep(FOLLOW.settleMs * 10 + FOLLOW.checkMs * 4)

    expect(events.slice(heard).filter((e) => e.type === "part.changed")).toEqual([])
    expect(
      events.slice(heard).filter((e) => e.type === "run.progress" || e.type === "job.ended"),
    ).toEqual([])
    expect(session.snapshot().run.state).toBe("idle")
    expect(readFileSync(study, "utf8")).toBe(saved)
    expect(statSync(study).mtimeMs).toBe(savedAt)
    // And it answers nothing more: whatever still holds it is told it has ended.
    const late = await session.execute({ cmd: "study.set", name: "Late" }, maya)
    expect(late).toMatchObject({ ok: false, error: { code: "SessionEnded" } })
  }, 120_000)
})
