import { copyFileSync, existsSync, readdirSync } from "node:fs"
import { join } from "node:path"
import type { OwnTab } from "@loadpath/contracts"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import type { SessionOptions } from "../src/index.ts"
import { example, maya, tempDir, testWorkspace } from "./helpers.ts"

/*
 * A script's tab on this machine: it works in the script's folder under the agent rules, and
 * keeps nothing in the projects folder until a person changes the study.
 */

const agent = { kind: "agent", name: "command line" } as const

const scriptTab = async (options: Partial<SessionOptions> = {}, writes: readonly string[] = []) => {
  const projects = tempDir("loadpath-projects-")
  const folder = tempDir("loadpath-script-")
  copyFileSync(example("l-bracket"), join(folder, "part.step"))
  const workspace = testWorkspace({ workDir: projects, projects: {}, ...options })
  const client = workspace.connect()
  const ask: OwnTab = {
    author: agent,
    script: { file: join(folder, "variant.json"), writes, sweepLimit: 2 },
    show: false,
  }
  const tab = await client.ownTab(ask)
  if (Result.isFailure(tab)) throw new Error(tab.failure.message)
  const send = async (command: unknown) => {
    const reply = await client.execute(command, agent)
    return reply.ok ? "ok" : reply.error.code
  }
  return { projects, folder, workspace, client, tab: tab.success, send }
}

const studies = (dir: string) => readdirSync(dir).filter((f) => f.endsWith(".loadpath.json"))

describe("a script's tab", () => {
  it("resolves paths next to the script, and saves nothing by itself", async () => {
    const { projects, folder, send } = await scriptTab()
    expect(await send({ cmd: "geometry.import", path: "part.step" })).toBe("ok")
    expect(await send({ cmd: "material.assign", material: "al-6061-t6" })).toBe("ok")
    expect(studies(projects)).toEqual([])
    expect(studies(folder)).toEqual([])
    expect(await send({ cmd: "study.save", path: "variant.loadpath.json" })).toBe("ok")
    expect(existsSync(join(folder, "variant.loadpath.json"))).toBe(true)
  })

  it("becomes a saved project when the person changes it", async () => {
    const { projects, workspace, tab, send } = await scriptTab()
    await send({ cmd: "geometry.import", path: "part.step" })
    await workspace.execute({ cmd: "tab.switch", tab: tab.id }, maya)
    await workspace.execute({ cmd: "mesh.set", size: "coarse" }, maya)
    expect(studies(projects)).toHaveLength(1)
  })

  it("writes next to the script and in the folders its command line named, nowhere else", async () => {
    const out = tempDir("loadpath-out-")
    const other = tempDir("loadpath-other-")
    const { send } = await scriptTab({}, [out])
    await send({ cmd: "geometry.import", path: "part.step" })
    expect(await send({ cmd: "study.save", path: join(out, "a.loadpath.json") })).toBe("ok")
    expect(await send({ cmd: "study.save", path: join(other, "a.loadpath.json") })).toBe(
      "PathOutsideStudy",
    )
  })

  it("stays inside the folders a company limits agents to", async () => {
    const allowed = tempDir("loadpath-allowed-")
    const { send } = await scriptTab({ agentFolders: { read: [allowed], write: [allowed] } })
    expect(await send({ cmd: "geometry.import", path: "part.step" })).toBe("PathOutsideStudy")
  })

  it("keeps the sweep limit its command line gave", async () => {
    const { client } = await scriptTab()
    const reply = await client.execute(
      { cmd: "study.sweep", parameter: { item: "load-1", field: "value" }, values: [1, 2, 3] },
      agent,
    )
    expect(reply.ok === false && reply.error.message).toMatch(/\b2\b/)
  })
})
