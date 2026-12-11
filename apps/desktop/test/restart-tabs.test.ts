import { existsSync } from "node:fs"
import { copyFile, writeFile } from "node:fs/promises"
import { basename, join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { type TabsView, tabsInOrder } from "@loadpath/contracts"
import { afterEach, describe, expect, it } from "vitest"
import { type Core, startCore } from "../src/server.ts"
import { createUnsavedGuard } from "../src/unsaved.ts"
import { holdRestart } from "../src/updates/restart.ts"
import { keepTabs, reopenTabs } from "../src/updates/restart-tabs.ts"

/*
 * Restarting to update reopens the tabs that were open: each study from its file, in order, with
 * the same one shown. Two real cores stand in for the two launches.
 */

const maya = { kind: "human", name: "Maya" } as const
const EXAMPLES = join(import.meta.dirname, "..", "..", "..", "examples")
const cores: Core[] = []
afterEach(async () => {
  for (const core of cores.splice(0)) await core.close()
})

const launch = async (workDir: string, userData: string) => {
  const core = await startCore({
    workDir,
    samplesDir: workDir,
    connector: "loadpath",
    tools: {},
    allowedOrigins: [],
    agentPort: 0,
    tokenDir: userData,
    recoveryDir: join(userData, "recovery"),
    printPdf: () => Promise.reject(new Error("No PDF printing in this test.")),
    paper: "A4",
    onAgentServer: () => undefined,
    log: () => undefined,
  })
  cores.push(core)
  return core
}

const files = (core: Core) =>
  tabsInOrder(core.workspace.tabs()).map((t) => (t.file === null ? null : basename(t.file)))

const scratch = async () => {
  const workDir = tempDir("loadpath-restart-")
  // Short: the agent socket lives under it, and a socket path must fit in 103 bytes on macOS.
  const userData = tempDir("loadpath-ud-")
  return { workDir, userData, file: join(userData, "restart-tabs.json") }
}

describe("tabs across a restart to update", () => {
  it("reopens each tab's study in order, with the same tab shown, once", async () => {
    const { workDir, userData, file } = await scratch()
    const before = await launch(workDir, userData)
    const w = before.workspace
    await w.execute({ cmd: "study.save", path: join(workDir, "bracket.loadpath.json") }, maya)
    await w.execute({ cmd: "tab.open" }, maya)
    await w.execute({ cmd: "study.set", name: "Hook" }, maya)
    await w.execute({ cmd: "study.save", path: join(workDir, "hook.loadpath.json") }, maya)
    await w.execute({ cmd: "tab.open" }, maya)
    const [, hook] = tabsInOrder(w.tabs())
    await w.execute({ cmd: "tab.switch", tab: hook?.id }, maya)
    await keepTabs(w, file)
    await before.close()
    cores.length = 0

    const after = await launch(workDir, userData)
    const log: string[] = []
    await reopenTabs(after.workspace, file, (line) => log.push(line))
    expect(files(after)).toEqual(["bracket.loadpath.json", "hook.loadpath.json", null])
    expect(after.workspace.tabs().shown.title).toBe("hook")
    expect(existsSync(file)).toBe(false)
    expect(log).toEqual(["reopened 3 tabs after the update"])

    // An ordinary launch after that opens one empty tab, as always.
    const again = await launch(workDir, userData)
    await reopenTabs(again.workspace, file, () => undefined)
    expect(files(again)).toEqual([null])
  })

  it("skips a study whose file is gone, and keeps the rest", async () => {
    const { workDir, userData, file } = await scratch()
    const before = await launch(workDir, userData)
    await before.workspace.execute(
      { cmd: "study.save", path: join(workDir, "bracket.loadpath.json") },
      maya,
    )
    await before.workspace.execute({ cmd: "tab.open" }, maya)
    await before.workspace.execute(
      { cmd: "study.save", path: join(workDir, "gone.loadpath.json") },
      maya,
    )
    await keepTabs(before.workspace, file)
    await writeFile(join(workDir, "gone.loadpath.json"), "not a study")

    const after = await launch(workDir, userData)
    const log: string[] = []
    await reopenTabs(after.workspace, file, (line) => log.push(line))
    expect(files(after)).toEqual(["bracket.loadpath.json"])
    expect(log[0]).toMatch(/^could not reopen .*gone\.loadpath\.json: /)
  })

  it("brings each study's last results back with it, without solving again", async () => {
    const { workDir, userData, file } = await scratch()
    await copyFile(join(EXAMPLES, "l-bracket.step"), join(workDir, "l-bracket.step"))
    const before = await launch(workDir, userData)
    const w = before.workspace
    const ok = async (command: unknown) => {
      const reply = await w.execute(command, maya)
      if (!reply.ok) throw new Error(reply.error.message)
      return reply
    }
    await ok({ cmd: "geometry.import", path: join(workDir, "l-bracket.step") })
    await ok({
      cmd: "study.apply",
      commands: [
        { cmd: "material.assign", material: "al-6061-t6" },
        { cmd: "support.add", kind: "fixed", target: { query: { kind: "hole", normal: "+Z" } } },
        { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
        { cmd: "mesh.set", size: "coarse" },
        { cmd: "study.set", targetSafetyFactor: 2 },
      ],
    })
    await ok({ cmd: "study.save", path: join(workDir, "bracket.loadpath.json") })
    await ok({ cmd: "study.run" })
    const summary = (await ok({ cmd: "results.summary" })).value
    await keepTabs(w, file)
    await before.close()
    cores.length = 0

    const after = await launch(workDir, userData)
    await reopenTabs(after.workspace, file, () => undefined)
    const results = after.workspace.shown().snapshot().results
    expect(results?.stale).toBe(false)
    const again = await after.workspace.execute({ cmd: "results.summary" }, maya)
    expect(again.ok && again.value).toEqual(summary)
    const run = await after.workspace.execute({ cmd: "study.run" }, maya)
    expect(run.ok && run.value).toMatchObject({ outcome: "alreadyFresh" })
  }, 300_000)

  it("keeps a person's and an agent's latest edits, which autosave wrote, without asking", async () => {
    const { workDir, userData, file } = await scratch()
    await copyFile(join(EXAMPLES, "l-bracket.step"), join(workDir, "l-bracket.step"))
    const before = await launch(workDir, userData)
    const w = before.workspace
    const strip: TabsView[] = []
    w.onTabs((view) => strip.push(view))
    const ok = async (command: unknown, author: unknown = maya) => {
      const reply = await w.execute(command, author)
      if (!reply.ok) throw new Error(reply.error.message)
    }
    await ok({ cmd: "study.sample", name: "l-bracket" })
    await ok({ cmd: "material.assign", material: "al-6061-t6" })
    await ok({ cmd: "mesh.set", size: "coarse" }, { kind: "agent", name: "Claude" })
    await Promise.resolve()
    // The strip says what the restart will find: nothing unsaved.
    expect(strip.at(-1)?.shown).toMatchObject({ title: "l-bracket", unsaved: false })
    const unsaved = createUnsavedGuard({
      sessions: w.sessions,
      workDir,
      prompt: {
        ask: () => Promise.reject(new Error("Asked about changes that were saved.")),
        chooseFile: () => Promise.resolve(null),
        failed: () => Promise.resolve(),
      },
    })
    expect(await holdRestart({ running: () => null, unsaved })).toBeNull()
    await keepTabs(w, file)
    await before.close()
    cores.length = 0

    const after = await launch(workDir, userData)
    await reopenTabs(after.workspace, file, () => undefined)
    const study = after.workspace.shown().snapshot()
    expect(study.material?.id).toBe("al-6061-t6")
    expect(study.mesh.size).toBe("coarse")
    expect(after.workspace.tabs().shown).toMatchObject({ title: "l-bracket", unsaved: false })
  }, 60_000)

  it("ignores a file it cannot read", async () => {
    const { workDir, userData, file } = await scratch()
    await writeFile(file, "{ not json")
    const after = await launch(workDir, userData)
    await reopenTabs(after.workspace, file, () => undefined)
    expect(files(after)).toEqual([null])
    expect(existsSync(file)).toBe(false)
  })
})
