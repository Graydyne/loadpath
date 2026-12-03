import { readdirSync, readFileSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"

// docs/CLEAN-ROOM.md: no vendor trademarks in product text (what users, agents or reports see) or
// in identifiers. Comments and docs may name a competitor ("familiar to SolidWorks users").
// The plot names in packages/viewport/src/fields.ts are the documented exception.

const ROOT = join(import.meta.dirname, "..")
const TRADEMARK = /SOLIDWORKS|SolidWorks|PropertyManager|FeatureManager|SimulationXpress|Dassault/
const CODE = /\.(ts|tsx|js|mjs|cjs)$/
const EXCEPTIONS = new Set(["packages/viewport/src/fields.ts"])
const SKIP_DIRS = new Set(["node_modules", "dist", "build", ".turbo", "coverage"])

const walk = (dir: string): string[] => {
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  return names.flatMap((n) => {
    if (SKIP_DIRS.has(n)) return []
    const p = join(dir, n)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
}

const sourceRoots = (parent: string) =>
  readdirSync(join(ROOT, parent)).map((d) => join(ROOT, parent, d, "src"))

/**
 * The code with its comments blanked out (strings, template literals and identifiers kept), so a
 * match is in something a program says or names. Line breaks are kept for line numbers.
 */
export function stripComments(src: string): string {
  let out = ""
  let i = 0
  let quote: string | null = null
  while (i < src.length) {
    const c = src[i] ?? ""
    const next = src[i + 1] ?? ""
    if (quote !== null) {
      out += c
      if (c === "\\") {
        out += next
        i += 2
        continue
      }
      if (c === quote) quote = null
      i += 1
    } else if (c === "/" && next === "/") {
      while (i < src.length && src[i] !== "\n") i += 1
    } else if (c === "/" && next === "*") {
      const end = src.indexOf("*/", i + 2)
      const stop = end === -1 ? src.length : end + 2
      out += src.slice(i, stop).replace(/[^\n]/g, "")
      i = stop
    } else {
      if (c === '"' || c === "'" || c === "`") quote = c
      out += c
      i += 1
    }
  }
  return out
}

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
