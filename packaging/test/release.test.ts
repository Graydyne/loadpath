import { mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { type Report, finish, parseReleaseArgs, reportPath } from "../src/release.ts"

// release.ts is how every installer is built and checked by hand (no CI runs on its own). Its
// report is what a release attaches; its exit code is what a person or agent trusts.

const report = (checks: Report["checks"]): Report => ({
  version: "0.2.0",
  gitHash: "3aad8e0",
  platform: "osx-64",
  signed: false,
  artefacts: [{ file: "Loadpath-0.2.0-x64.dmg", sha256: "ab".repeat(32), bytes: 219647877 }],
  checks,
  timings: { tools: 1200, installer: 76000 },
})

describe("release.ts", () => {
  it("takes a platform and the sign and verify switches, both off unless given", () => {
    expect(parseReleaseArgs(["--platform", "osx-64"])).toEqual({
      platform: "osx-64",
      sign: false,
      verify: false,
    })
    expect(parseReleaseArgs(["--platform", "osx-arm64", "--sign", "--verify"])).toEqual({
      platform: "osx-arm64",
      sign: true,
      verify: true,
    })
  })

  it("refuses an unknown platform, a missing one, and signing outside macOS", () => {
    expect(() => parseReleaseArgs([])).toThrow(/Usage/)
    expect(() => parseReleaseArgs(["--platform", "osx-universal"])).toThrow(/Usage/)
    expect(() => parseReleaseArgs(["--platform", "win-64", "--sign"])).toThrow(/macOS builds only/)
    expect(() => parseReleaseArgs(["--platform", "osx-64", "--publish"])).toThrow()
  })

  it("writes the report where the release picks it up, and exits 0 when every check passed", () => {
    expect(reportPath("osx-64")).toMatch(/packaging\/out\/osx-64\/report\.json$/)
    const file = join(mkdtempSync(join(tmpdir(), "loadpath-release-")), "osx-64", "report.json")
    const passed = report([{ name: "arch", ok: true, detail: "183 Mach-O files, all osx-64" }])
    expect(finish(passed, file)).toBe(0)
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(passed)
  })

  it("exits non-zero when any check failed, a check that could not run included", () => {
    const file = join(mkdtempSync(join(tmpdir(), "loadpath-release-")), "report.json")
    const blocked = report([
      { name: "arch", ok: true, detail: "183 Mach-O files, all osx-64" },
      { name: "launch", ok: false, detail: "not verified: Rosetta 2 is not installed" },
    ])
    expect(finish(blocked, file)).toBe(1)
    expect(finish(report([]), file)).toBe(0)
  })
})
