import { mkdtemp, readFile, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { DEFAULT_PREFS, decodePrefs, readPrefs, writePrefs } from "../src/prefs.ts"

const tempFile = async () => join(await mkdtemp(join(tmpdir(), "loadpath-prefs-")), "prefs.json")

describe("preferences", () => {
  it("defaults to the dark theme", () => {
    expect(DEFAULT_PREFS).toEqual({ theme: "dark" })
  })

  it.each([
    ["null", null],
    ["a string", "yes"],
    ["a wrong type", { theme: 1 }],
    ["a missing key", {}],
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
    await writePrefs(file, { theme: "light" })
    expect(await readPrefs(file)).toEqual({ theme: "light" })
  })

  // The agent server is always open now; an old "off" must not survive in any form.
  it("drops the removed agentAccess key from an old file, and the next write leaves it out", async () => {
    const file = await tempFile()
    await writeFile(file, JSON.stringify({ agentAccess: false, theme: "light" }))
    const prefs = await readPrefs(file)
    expect(prefs).toEqual({ theme: "light" })
    await writePrefs(file, prefs)
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual({ theme: "light" })
  })
})
