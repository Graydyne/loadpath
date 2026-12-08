import { existsSync } from "node:fs"
import { mkdtemp, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { basename, join } from "node:path"
import { tabsInOrder } from "@loadpath/contracts"
import { afterEach, describe, expect, it } from "vitest"
import { type Core, startCore } from "../src/server.ts"
import { keepTabs, reopenTabs } from "../src/updates/restart-tabs.ts"

/*
 * Restarting to update reopens the tabs that were open: each study from its file, in order, with
 * the same one shown. Two real cores stand in for the two launches.
 */

const maya = { kind: "human", name: "Maya" } as const
const cores: Core[] = []
afterEach(async () => {
  for (const core of cores.splice(0)) await core.close()
})

const launch = async (workDir: string, userData: string) => {
  const core = await startCore({
    workDir,
    samplesDir: workDir,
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
  const workDir = await mkdtemp(join(tmpdir(), "loadpath-restart-"))
  // Short: the agent socket lives under it, and a socket path must fit in 103 bytes on macOS.
  const userData = await mkdtemp(join(tmpdir(), "lp-ud-"))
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

  it("ignores a file it cannot read", async () => {
    const { workDir, userData, file } = await scratch()
    await writeFile(file, "{ not json")
    const after = await launch(workDir, userData)
    await reopenTabs(after.workspace, file, () => undefined)
    expect(files(after)).toEqual([null])
    expect(existsSync(file)).toBe(false)
  })
})
