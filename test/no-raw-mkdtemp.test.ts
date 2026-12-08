import { readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import { stripComments, walk } from "./source-scan"

// Sessions and tests once made temp folders with mkdtemp and never removed them: 67,752 folders,
// 104 GB. Temp folders come from @loadpath/temp only, where each belongs to a scope and is removed
// when the scope closes: `tempDirScoped`, `ownedTempDirScoped`, `withTempDir` or `withTempDirSync`
// in code, `tempDir` from @loadpath/temp/testing in tests. No product code (a `src` folder) and no
// test calls mkdtemp or Effect's makeTempDirectory. Developer scripts outside them (a demo
// recording, the hero renders) may keep a folder on purpose, for a person to look at.

const ROOT = join(import.meta.dirname, "..")
const CODE = /\.(ts|tsx|mts|cts|js|mjs|cjs)$/
const DIRS = ["apps", "packages", "packaging", "benchmarks", "evals", "scripts", "docs", "test"]
/** Product code and tests: a file in a `src` or `test` folder, or a test file. */
const COVERED = /(^|\/)(src|test)\/|\.test\.[cm]?[jt]sx?$/

/** The files allowed to make a temp folder directly, and why. */
const ALLOWED: ReadonlyMap<string, string> = new Map([
  ["packages/temp/src/temp-dir.ts", "the helper itself"],
  [
    "test/isolate-user-folders.ts",
    "the test run's own temp folder: short, for socket paths, and removed by the global teardown",
  ],
])

const RAW = /\bmkdtemp(?:Sync|Disposable|DisposableSync)?\b|\bmakeTempDirectory(?:Scoped)?\b/g

/** Each raw temp-folder call in `src`, as `file:line`. */
export const rawTempDirs = (file: string, src: string): string[] => {
  const code = stripComments(src)
  return [...code.matchAll(RAW)].map(
    (m) => `${file}:${code.slice(0, m.index).split("\n").length}: ${m[0]}`,
  )
}

describe("temp folders come from @loadpath/temp", () => {
  it("finds mkdtemp and makeTempDirectory in code, and not in a comment", () => {
    expect(rawTempDirs("a.ts", 'const dir = mkdtempSync(join(tmpdir(), "x-"))')).toEqual([
      "a.ts:1: mkdtempSync",
    ])
    expect(rawTempDirs("a.ts", 'import { mkdtemp } from "node:fs/promises"')).toEqual([
      "a.ts:1: mkdtemp",
    ])
    expect(rawTempDirs("a.ts", "\nyield* fs.makeTempDirectoryScoped()")).toEqual([
      "a.ts:2: makeTempDirectoryScoped",
    ])
    expect(rawTempDirs("a.ts", "// never mkdtemp here")).toEqual([])
    expect(rawTempDirs("a.ts", 'tempDir("loadpath-cli-")')).toEqual([])
  })

  it("is how every file outside the helper makes one", () => {
    const files = DIRS.flatMap((dir) => walk(join(ROOT, dir)))
      .filter((f) => CODE.test(f))
      .map((f) => relative(ROOT, f))
      .filter((f) => COVERED.test(f) && !ALLOWED.has(f) && f !== "test/no-raw-mkdtemp.test.ts")
    expect(files.length).toBeGreaterThan(500)
    expect(files.flatMap((f) => rawTempDirs(f, readFileSync(join(ROOT, f), "utf8")))).toEqual([])
  })
})
