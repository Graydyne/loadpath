import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { SIMJEB_LICENCE_FLAG, acceptSimjebLicence } from "../src/simjeb-data.ts"

// SimJEB's CAD files are licensed for non-commercial use only, so nothing may fetch them unless
// the person running the bench has said they accept that licence.

const SRC = resolve(import.meta.dirname, "../src")

/** Every module under src/ that `entry` reaches through relative imports. */
const reachable = (entry: string): Set<string> => {
  const seen = new Set<string>()
  const visit = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    const text = readFileSync(file, "utf8")
    for (const m of text.matchAll(/(?:from\s+|import\s*\(?\s*)"(\.{1,2}\/[^"]+)"/g))
      visit(resolve(dirname(file), m[1] ?? ""))
  }
  visit(join(SRC, entry))
  return seen
}

describe("SimJEB is opt-in", () => {
  it("bun run bench never loads the module that downloads SimJEB", () => {
    const modules = [...reachable("main.ts")].map((f) => f.slice(SRC.length + 1))
    expect(modules).toContain("suite.ts")
    expect(modules).not.toContain("simjeb-data.ts")
    expect(modules).not.toContain("remote-zip.ts")
  })

  it("accepts the licence only when the flag is given", () => {
    const refused = acceptSimjebLicence(false)
    expect(Result.isFailure(refused)).toBe(true)
    if (Result.isFailure(refused)) {
      expect(refused.failure).toContain("non-commercial")
      expect(refused.failure).toContain(SIMJEB_LICENCE_FLAG)
    }
    expect(Result.isSuccess(acceptSimjebLicence(true))).toBe(true)
  })

  it("bench:simjeb stops before fetching anything without the flag", () => {
    const run = spawnSync(process.execPath, ["--import", "tsx", join(SRC, "simjeb-main.ts")], {
      cwd: resolve(SRC, ".."),
      encoding: "utf8",
      timeout: 60_000,
    })
    expect(run.status).toBe(2)
    expect(run.stderr).toContain(SIMJEB_LICENCE_FLAG)
    expect(run.stderr).not.toContain("SimJEB:")
  })
})
