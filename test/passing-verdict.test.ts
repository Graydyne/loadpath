import { readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import { stripComments, walk } from "./source-scan"

// `passingVerdict` (packages/study/src/verdict.ts) is the one place a part can pass: it asks how
// far the part moves first. The types stop a verdict function passing a part any other way; this
// stops a pipeline writing the summary's words itself, which is plain data.

const ROOT = join(import.meta.dirname, "..")
const SCANNED = ["packages/study/src", "packages/session-core/src", "apps/server/src"]
const HOME = "packages/study/src/verdict.ts"

const PASSES =
  /\boutcome:\s*["'](?:holds|yieldsLocally)["']|\bpass:\s*true\b|VERDICT_PASS\.(?:holds|yieldsLocally)\b/

describe("passing a part", () => {
  it("finds a pass written by hand, and not one that is read", () => {
    expect(PASSES.test(`return { outcome: "holds", headline }`)).toBe(true)
    expect(PASSES.test(`pass: VERDICT_PASS.holds,`)).toBe(true)
    expect(PASSES.test(`verdict.outcome === "holds"`)).toBe(false)
    expect(PASSES.test(`outcomes: ["holds", "fails"]`)).toBe(false)
  })

  it("happens only in passingVerdict", () => {
    const found = SCANNED.flatMap((dir) => walk(join(ROOT, dir)))
      .filter((f) => f.endsWith(".ts") && relative(ROOT, f) !== HOME)
      .filter((f) => PASSES.test(stripComments(readFileSync(f, "utf8"))))
      .map((f) => relative(ROOT, f))
    expect(found, "pass a part with passingVerdict(outcome, headline, motion)").toEqual([])
  })
})
