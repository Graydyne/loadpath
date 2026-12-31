import { readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import { stripComments, walk } from "./source-scan"

// `.tools` is untracked, so a linked git worktree has none: `<repo>/.tools` built by hand points
// at nothing there. Code asks packaging/src/checkout.ts (checkoutOf(repo).tools, or toolsCheckout
// in @loadpath/tools), which falls back to the main worktree's bundle.

const ROOT = join(import.meta.dirname, "..")
const CODE = /\.(ts|tsx|mts|js|mjs)$/
/** The lookup itself, tests that build fake checkouts, and this file's own examples. */
const ALLOWED = [
  "packaging/src/checkout.ts",
  "packages/tools/test/",
  "test/no-tools-path.test.ts",
  "test/setup-tools.test.ts",
]

const HAND_BUILT = [/join\([^)\n]*["'`]\.tools["'`]/, /["'`/][^"'`\s]*\.tools\//]

const handBuilt = (file: string, src: string): string[] =>
  stripComments(src)
    .split("\n")
    .flatMap((line, i) => (HAND_BUILT.some((re) => re.test(line)) ? [`${file}:${i + 1}`] : []))

describe("no hand-built .tools paths", () => {
  it("finds a joined or literal path, and not one in a comment", () => {
    expect(handBuilt("a.ts", 'join(REPO, ".tools", "env")')).toEqual(["a.ts:1"])
    expect(handBuilt("a.ts", 'at("../../.tools/env/bin/python")')).toEqual(["a.ts:1"])
    expect(handBuilt("a.ts", "// lives in .tools/env\nconst SKIP = ['.tools']")).toEqual([])
  })

  it("is clean outside the checkout lookup", () => {
    const files = ["apps", "packages", "packaging", "benchmarks", "evals", "scripts", "test"]
      .flatMap((dir) => walk(join(ROOT, dir)))
      .filter((f) => CODE.test(f) && !f.includes("/out/"))
      .map((f) => relative(ROOT, f))
      .filter((f) => !ALLOWED.some((a) => f.startsWith(a)))
    expect(files.length).toBeGreaterThan(100)
    expect(files.flatMap((f) => handBuilt(f, readFileSync(join(ROOT, f), "utf8")))).toEqual([])
  })
})
