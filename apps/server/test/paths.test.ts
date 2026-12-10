import { copyFileSync, existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { claude, example, fail, maya, newSession, ok, tempDir, valueOf } from "./helpers.ts"

/*
 * By default anyone may read any file (importing a part or opening a study overwrites nothing). An
 * agent may write only inside the study folder (and folders the host allows); a person may write
 * anywhere. Company limits: agent-folders.test.ts.
 */

describe("files agents write", () => {
  it("refuses a path that climbs out of the study folder", async () => {
    const session = newSession()
    const error = await fail(session, { cmd: "study.save", path: "../../etc/x" }, claude)
    expect(error.code).toBe("PathOutsideStudy")
    expect(error.fix).toMatch(/^Choose a path inside .+, or ask the user to allow the folder\.$/)
    expect(error.retry).toBe("after-fix")
  })

  it("refuses an absolute path outside the study folder, writing nothing", async () => {
    const session = newSession()
    const target = join(tempDir("loadpath-elsewhere-"), "study.loadpath.json")
    const error = await fail(session, { cmd: "study.save", path: target }, claude)
    expect(error.code).toBe("PathOutsideStudy")
    expect(existsSync(target)).toBe(false)
  })

  it("accepts a relative path inside the study folder", async () => {
    const session = newSession()
    const saved = await ok(session, { cmd: "study.save", path: "out/study.loadpath.json" }, claude)
    const { path } = valueOf("study.save", saved)
    expect(existsSync(path)).toBe(true)
  })

  it("lets a person save anywhere", async () => {
    const session = newSession()
    const target = join(tempDir("loadpath-elsewhere-"), "study.loadpath.json")
    await ok(session, { cmd: "study.save", path: target }, maya)
    expect(existsSync(target)).toBe(true)
  })
})

describe("files agents read", () => {
  it("imports a part from any folder", async () => {
    const downloads = tempDir("loadpath-downloads-")
    copyFileSync(example("l-bracket"), join(downloads, "bracket.step"))
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: join(downloads, "bracket.step") }, claude)
    expect(session.snapshot().geometry.status).toBe("loaded")
  })

  it("opens a study from any folder, but may not save over it or next to it", async () => {
    const elsewhere = tempDir("loadpath-elsewhere-")
    const file = join(elsewhere, "study.loadpath.json")
    await ok(newSession(), { cmd: "study.save", path: file }, maya)
    const before = readFileSync(file, "utf8")

    const session = newSession()
    await ok(session, { cmd: "study.open", path: file }, claude)
    await ok(session, { cmd: "study.set", name: "changed by the agent" }, claude)
    const over = await fail(session, { cmd: "study.save" }, claude)
    expect(over.code).toBe("PathOutsideStudy")
    const beside = await fail(session, { cmd: "study.save", path: "copy.loadpath.json" }, claude)
    expect(beside.code).toBe("PathOutsideStudy")
    expect(readFileSync(file, "utf8")).toBe(before)
    // A person who opens it lets agents work beside it.
    await ok(session, { cmd: "study.open", path: file }, maya)
    await ok(session, { cmd: "study.save", path: "copy.loadpath.json" }, claude)
    expect(existsSync(join(elsewhere, "copy.loadpath.json"))).toBe(true)
  })
})
