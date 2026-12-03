import { mkdtemp, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { DEFAULT_PREFS, decodePrefs, readPrefs, writePrefs } from "../src/prefs.ts"

const tempFile = async () => join(await mkdtemp(join(tmpdir(), "loadpath-prefs-")), "prefs.json")

describe("preferences", () => {
  it("defaults to agent access off", () => {
    expect(DEFAULT_PREFS).toEqual({ agentAccess: false, theme: "dark" })
  })

  it.each([
    ["null", null],
    ["a string", "yes"],
    ["a wrong type", { agentAccess: "true" }],
    ["a missing key", {}],
  ])("decodes %s as the defaults", (_label, raw) => {
    expect(decodePrefs(raw)).toEqual(DEFAULT_PREFS)
  })

  it("reads a missing file as the defaults", async () => {
    expect(await readPrefs(await tempFile())).toEqual(DEFAULT_PREFS)
  })

  it("reads a corrupt file as the defaults", async () => {
    const file = await tempFile()
    await writeFile(file, '{"agentAccess": tr')
    expect(await readPrefs(file)).toEqual(DEFAULT_PREFS)
  })

  it("round-trips what it writes", async () => {
    const file = await tempFile()
    await writePrefs(file, { agentAccess: true, theme: "light" })
    expect(await readPrefs(file)).toEqual({ agentAccess: true, theme: "light" })
  })

  it("keeps agent access from a file written before the theme existed", () => {
    expect(decodePrefs({ agentAccess: true })).toEqual({ agentAccess: true, theme: "dark" })
  })
})
