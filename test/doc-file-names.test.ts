import { readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import { walk } from "./source-scan"

// The docs that describe the code as it is name its files. When a file is renamed or split, a
// stale name sends the next reader to nothing, so every source file these docs name must exist.
// Plans (docs/specs, the waves in PARITY.md) name files that are yet to be written and are not
// checked.

const ROOT = join(import.meta.dirname, "..")
const DOCS = [
  "AGENTS.md",
  "docs/ARCHITECTURE.md",
  "docs/EFFECT.md",
  "docs/RESULTS-METHOD.md",
  "docs/CLEAN-ROOM.md",
]
const DIRS = ["apps", "packages", "packaging", "benchmarks", "evals", "scripts", "test"]

/** Backticked source file names: `steps.ts`, `packages/tools/src/resolve.ts`. Globs are skipped. */
const NAMED = /`([\w./-]+\.(?:tsx?|mts|mjs|py|sh))`/g

/** The names in `text` that no file in `files` ends with. */
const missingNames = (text: string, files: readonly string[]): string[] =>
  [...text.matchAll(NAMED)]
    .map((m) => m[1] ?? "")
    .filter((name) => !files.some((f) => f === name || f.endsWith(`/${name}`)))

describe("file names in the docs", () => {
  it("finds a renamed file and accepts a path suffix", () => {
    const files = ["packages/solver-calculix/src/static-step.ts"]
    expect(missingNames("`steps/static.ts` and `static-step.ts`", files)).toEqual([
      "steps/static.ts",
    ])
    expect(missingNames("`src/static-step.ts`, `*.py`, `tsc`", files)).toEqual([])
  })

  it("name files that exist", () => {
    const files = DIRS.flatMap((dir) => walk(join(ROOT, dir))).map((f) => relative(ROOT, f))
    expect(files.length).toBeGreaterThan(100)
    const missing = DOCS.flatMap((doc) =>
      missingNames(readFileSync(join(ROOT, doc), "utf8"), files).map((name) => `${doc}: ${name}`),
    )
    expect(missing).toEqual([])
  })
})
