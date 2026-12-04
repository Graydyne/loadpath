import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import { stripComments, walk } from "./source-scan"

// docs/CLEAN-ROOM.md: no vendor trademarks in product text (what users, agents or reports see) or
// in identifiers. Comments and docs may name a competitor ("familiar to SolidWorks users").
// The plot names in packages/viewport/src/fields.ts are the documented exception.

const ROOT = join(import.meta.dirname, "..")
const TRADEMARK = /SOLIDWORKS|SolidWorks|PropertyManager|FeatureManager|SimulationXpress|Dassault/
const CODE = /\.(ts|tsx|js|mjs|cjs)$/
const EXCEPTIONS = new Set(["packages/viewport/src/fields.ts"])

const sourceRoots = (parent: string) =>
  readdirSync(join(ROOT, parent)).map((d) => join(ROOT, parent, d, "src"))

/** "file:line: text" for every trademark outside comments (code) or anywhere (agent-facing text). */
function findings(files: readonly string[], code: boolean): string[] {
  return files.flatMap((f) => {
    const rel = relative(ROOT, f)
    if (EXCEPTIONS.has(rel)) return []
    const text = readFileSync(f, "utf8")
    const scanned = code ? stripComments(text) : text
    return scanned
      .split("\n")
      .flatMap((line, n) =>
        TRADEMARK.test(line) ? [`${rel}:${n + 1}: ${line.trim().slice(0, 120)}`] : [],
      )
  })
}

describe("clean room", () => {
  it("strips comments but keeps strings", () => {
    expect(stripComments('a // SolidWorks\nb /* x */ "// kept"')).toBe('a \nb  "// kept"')
  })

  it("has no vendor trademark in identifiers or strings under apps/*/src and packages/*/src", () => {
    const files = [...sourceRoots("apps"), ...sourceRoots("packages")]
      .flatMap(walk)
      .filter((f) => CODE.test(f))
    expect(findings(files, true)).toEqual([])
  })

  it("has none in the skills agents read", () => {
    const files = walk(join(ROOT, "skills")).filter((f) => /\.(md|json|txt|ts|mjs)$/.test(f))
    expect(findings(files, false)).toEqual([])
  })
})
