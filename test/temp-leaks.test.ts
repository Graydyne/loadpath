import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { OWNER_FILE } from "@loadpath/temp"
import { tempDir } from "@loadpath/temp/testing"
import { describe, expect, it } from "vitest"
import { clearRunFolder, describeLeaks, findTempLeaks } from "./temp-leaks.ts"

const alive = (pid: number) => pid === 100

const folder = (root: string, name: string, owner?: number) => {
  mkdirSync(join(root, name))
  if (owner !== undefined) writeFileSync(join(root, name, OWNER_FILE), `${owner}\n`)
}

describe("the temp folders a run leaves", () => {
  it("is every loadpath folder left, except those a running process owns", () => {
    const root = tempDir()
    folder(root, "loadpath-cli-abc123")
    folder(root, "loadpath-session-dead01", 200)
    folder(root, "loadpath-session-live01", 100)
    folder(root, "home")
    folder(root, "playwright-profile")
    expect(findTempLeaks(root, alive)).toEqual({
      leaked: ["loadpath-cli-abc123", "loadpath-session-dead01"],
      live: ["loadpath-session-live01"],
    })
  })

  it("are cleared with the run folder, but a live process's folder stays", () => {
    const root = tempDir()
    folder(root, "loadpath-cli-abc123")
    folder(root, "loadpath-session-live01", 100)
    clearRunFolder(root, ["loadpath-session-live01"])
    expect(readdirSync(root)).toEqual(["loadpath-session-live01"])
    clearRunFolder(root, [])
    expect(existsSync(root)).toBe(false)
  })

  it("say which test made them, when tempDir made them", () => {
    const made = tempDir("loadpath-temp-leaks-")
    const root = tmpdir()
    const name = made.slice(root.length + 1)
    expect(describeLeaks(root, [name, "loadpath-raw-abc123"])).toEqual([
      `${name} (made by test/temp-leaks.test.ts > the temp folders a run leaves > say which test made them, when tempDir made them)`,
      "loadpath-raw-abc123",
    ])
  })

  it("are made in the run's own temp folder, so other runs on this machine cannot mix in", () => {
    expect(tmpdir()).toBe(process.env["LOADPATH_TEST_FOLDERS"])
  })
})
