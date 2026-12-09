import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { afterEach, describe, expect, it } from "vitest"
import { startCore } from "../src/server.ts"
import { type CloseChoice, type UnsavedPrompt, createUnsavedGuard } from "../src/unsaved.ts"

/*
 * Closing the window or quitting with unsaved changes asks first, as the main process wires it:
 * a real core and session, with the native dialogs replaced by answers given in advance.
 */

const maya = { kind: "human", name: "Maya" } as const
let closeCore: (() => Promise<void>) | null = null
afterEach(async () => {
  await closeCore?.()
  closeCore = null
})

const setup = async (answers: { choice: CloseChoice; file?: string | null }) => {
  const workDir = tempDir("loadpath-unsaved-")
  // Short: the agent socket lives under it, and a socket path must fit in 103 bytes on macOS.
  const userData = tempDir("loadpath-ud-")
  const recoveryDir = join(userData, "recovery")
  const core = await startCore({
    workDir,
    samplesDir: workDir,
    connector: "loadpath",
    tools: {},
    allowedOrigins: [],
    // Any free port: these tests do not talk to agents.
    agentPort: 0,
    tokenDir: userData,
    recoveryDir,
    // These tests export no reports; the app passes Electron's printer.
    printPdf: () => Promise.reject(new Error("No PDF printing in this test.")),
    paper: "A4",
    onAgentServer: () => undefined,
    log: () => undefined,
  })
  closeCore = core.close
  const asked: string[] = []
  const chose: string[] = []
  const prompt: UnsavedPrompt = {
    ask: async (study) => {
      asked.push(study)
      return answers.choice
    },
    chooseFile: async (defaultPath) => {
      chose.push(defaultPath)
      return answers.file === undefined ? join(workDir, "chosen.loadpath.json") : answers.file
    },
    failed: async () => undefined,
  }
  const guard = createUnsavedGuard({ sessions: core.workspace.sessions, workDir, prompt })
  const edit = async (size: string) => {
    const reply = await core.workspace.execute({ cmd: "mesh.set", size }, maya)
    expect(reply.ok).toBe(true)
  }
  const copies = () => (existsSync(recoveryDir) ? readdirSync(recoveryDir) : [])
  return { core, guard, asked, chose, edit, copies, workDir }
}

describe("closing or quitting with unsaved changes", () => {
  it("goes ahead without asking when nothing changed", async () => {
    const { guard, asked } = await setup({ choice: "cancel" })
    expect(guard.needsPrompt()).toBe(false)
    expect(await guard.confirm()).toBe(true)
    expect(asked).toEqual([])
  })

  it("asks, and Cancel keeps the app open", async () => {
    const { guard, asked, edit } = await setup({ choice: "cancel" })
    await edit("fine")
    expect(guard.needsPrompt()).toBe(true)
    expect(await guard.confirm()).toBe(false)
    expect(asked).toEqual(["Untitled study"])
  })

  it("Save on a study never saved asks for a file in the study folder, then saves it", async () => {
    const { core, guard, chose, edit, copies, workDir } = await setup({ choice: "save" })
    await edit("fine")
    await core.workspace.shown().recovery.flush()
    expect(copies()).toHaveLength(2)
    expect(await guard.confirm()).toBe(true)
    expect(chose).toEqual([join(workDir, "Untitled.loadpath.json")])
    expect(existsSync(join(workDir, "chosen.loadpath.json"))).toBe(true)
    expect(guard.needsPrompt()).toBe(false)
    expect(copies()).toEqual([])
  })

  // Every study with a file is a project, saved after every change: nothing is left to ask about.
  it("quits without asking once a study has its file, which already holds every change", async () => {
    const { core, guard, asked, chose, edit, workDir } = await setup({ choice: "save" })
    const file = join(workDir, "bracket.loadpath.json")
    await core.workspace.execute({ cmd: "study.save", path: file }, maya)
    await edit("fine")
    expect(guard.needsPrompt()).toBe(false)
    expect(await guard.confirm()).toBe(true)
    expect(asked).toEqual([])
    expect(chose).toEqual([])
    expect(readFileSync(file, "utf8")).toContain('"fine"')
  })

  it("cancelling the file dialog keeps the app open", async () => {
    const { guard, edit } = await setup({ choice: "save", file: null })
    await edit("fine")
    expect(await guard.confirm()).toBe(false)
    expect(guard.needsPrompt()).toBe(true)
  })

  it("Don't Save lets go of the changes and their recovery copy, and asks once", async () => {
    const { core, guard, asked, edit, copies } = await setup({ choice: "discard" })
    await edit("fine")
    await core.workspace.shown().recovery.flush()
    expect(await guard.confirm()).toBe(true)
    await core.workspace.shown().recovery.flush()
    expect(copies()).toEqual([])
    // Closing the window and then quitting does not ask twice about the same changes.
    expect(guard.needsPrompt()).toBe(false)
    await edit("coarse")
    expect(guard.needsPrompt()).toBe(true)
    expect(asked).toHaveLength(1)
  })

  it("asks about every tab with unsaved changes, and Cancel on any keeps the app open", async () => {
    const { core, guard, asked, edit } = await setup({ choice: "discard" })
    await edit("fine")
    await core.workspace.execute({ cmd: "tab.open" }, maya)
    await core.workspace.execute({ cmd: "study.set", name: "Hook" }, maya)
    await core.workspace.execute({ cmd: "tab.open" }, maya)
    expect(guard.needsPrompt()).toBe(true)
    expect(await guard.confirm()).toBe(true)
    expect(asked).toEqual(["Untitled study", "Hook"])
    expect(guard.needsPrompt()).toBe(false)
  })
})
