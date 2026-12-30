import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { describe, expect, it } from "vitest"
import {
  DEFAULT_PREFS,
  decodePrefs,
  prefsWritten,
  projectsFolderOf,
  readPrefs,
  writePrefs,
} from "../src/prefs.ts"

const tempFile = async () => join(tempDir("loadpath-prefs-"), "prefs.json")

describe("preferences", () => {
  it("defaults to the dark theme", () => {
    expect(DEFAULT_PREFS).toEqual({
      theme: "dark",
      projectsFolder: null,
      skippedUpdate: null,
      standardsFile: null,
      agentFolders: { read: null, write: null },
      window: null,
    })
  })

  it.each([
    ["null", null],
    ["a string", "yes"],
    ["a wrong type", { theme: 1 }],
    ["a missing key", {}],
    ["a relative projects folder", { projectsFolder: "Documents/Loadpath" }],
    ["a skipped update that is not a version", { skippedUpdate: "latest" }],
    ["a relative standards file", { standardsFile: "loadpath.standards.json" }],
    ["a window with no size", { window: { x: 0, y: 0, width: 0, height: 600, state: "normal" } }],
    [
      "a window in an unknown state",
      { window: { x: 0, y: 0, width: 800, height: 600, state: "tiny" } },
    ],
    [
      "a window placed nowhere",
      { window: { x: null, y: 0, width: 800, height: 600, state: "normal" } },
    ],
    ["a relative agent folder", { agentFolders: { read: ["Parts"], write: null } }],
  ])("decodes %s as the defaults", (_label, raw) => {
    expect(decodePrefs(raw)).toEqual(DEFAULT_PREFS)
  })

  it("reads a missing file as the defaults", async () => {
    expect(await readPrefs(await tempFile())).toEqual(DEFAULT_PREFS)
  })

  it("reads a corrupt file as the defaults", async () => {
    const file = await tempFile()
    await writeFile(file, '{"theme": li')
    expect(await readPrefs(file)).toEqual(DEFAULT_PREFS)
  })

  it("round-trips what it writes", async () => {
    const file = await tempFile()
    const prefs = {
      theme: "light",
      projectsFolder: "/Users/maya/Work/FEA",
      skippedUpdate: "0.3.0-beta.1",
      standardsFile: "/Users/maya/Work/acme/loadpath.standards.json",
      agentFolders: { read: ["/Users/maya/Parts"], write: ["/Users/maya/Studies"] },
      window: { x: -1200, y: 25, width: 756, height: 870, state: "zoomed" },
    } as const
    await writePrefs(file, prefs)
    expect(await readPrefs(file)).toEqual(prefs)
  })

  it("ends as the last of several changes written together", async () => {
    const file = await tempFile()
    const themes = ["light", "dark", "light", "dark", "light"] as const
    for (const theme of themes) void writePrefs(file, { ...DEFAULT_PREFS, theme })
    await prefsWritten()
    expect((await readPrefs(file)).theme).toBe("light")
  })

  it("keeps projects in the folder the person chose, unless the launch fixes one", () => {
    const chosen = {
      theme: "dark",
      projectsFolder: "/Users/maya/Work/FEA",
      skippedUpdate: null,
      standardsFile: null,
      agentFolders: { read: null, write: null },
      window: null,
    } as const
    const launch = { workDir: "/Users/maya/Documents/Loadpath", projectsFixed: false }
    expect(projectsFolderOf(launch, DEFAULT_PREFS)).toBe("/Users/maya/Documents/Loadpath")
    expect(projectsFolderOf(launch, chosen)).toBe("/Users/maya/Work/FEA")
    // LOADPATH_STUDY_DIR (tests, side-by-side runs) wins over the preference.
    expect(projectsFolderOf({ workDir: "/tmp/run", projectsFixed: true }, chosen)).toBe("/tmp/run")
  })

  // The agent server is always open now; an old "off" must not survive in any form.
  it("drops the removed agentAccess key from an old file, and the next write leaves it out", async () => {
    const file = await tempFile()
    await writeFile(file, JSON.stringify({ agentAccess: false, theme: "light" }))
    const prefs = await readPrefs(file)
    expect(prefs).toEqual({
      theme: "light",
      projectsFolder: null,
      skippedUpdate: null,
      standardsFile: null,
      agentFolders: { read: null, write: null },
      window: null,
    })
    await writePrefs(file, prefs)
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual({
      theme: "light",
      projectsFolder: null,
      skippedUpdate: null,
      standardsFile: null,
      agentFolders: { read: null, write: null },
      window: null,
    })
  })
})
