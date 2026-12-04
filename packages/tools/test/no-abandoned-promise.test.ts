import { readFileSync, readdirSync } from "node:fs"
import { join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"

// `Effect.promise((signal) => work(signal))` (and `Effect.tryPromise` the same way) aborts the
// signal when interrupted but does not wait for `work` to settle: the interruption completes while
// the work, and any tool process it started, is still running. study.cancel answered that way
// while three ccx probes were alive. Promise work that takes a signal goes through `untilSettled`
// from @loadpath/tools, which waits.

const ROOT = fileURLToPath(new URL("../../..", import.meta.url))
const SOURCES = ["apps", "packages", "benchmarks", "scripts"]
const SKIP = new Set(["node_modules", "dist", "out", ".tools"])

/** `Effect.promise(` or `Effect.tryPromise(` whose function takes a parameter (the signal). */
const ABANDONING =
  /Effect\.(?:promise|tryPromise)\(\s*(?:\{\s*try:\s*)?(?:async\s*)?(?:\(\s*[A-Za-z_$][\w$]*|[A-Za-z_$][\w$]*\s*=>)/g

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (SKIP.has(entry.name)) return []
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return /\.tsx?$/.test(entry.name) ? [path] : []
  })

describe("promise work that takes an AbortSignal", () => {
  it("goes through untilSettled, never Effect.promise or Effect.tryPromise", () => {
    const found = SOURCES.flatMap((top) => sources(join(ROOT, top)))
      .filter((file) => !file.endsWith("no-abandoned-promise.test.ts"))
      .flatMap((file) =>
        [...readFileSync(file, "utf8").matchAll(ABANDONING)].map(
          (m) => `${relative(ROOT, file)}: ${m[0]}`,
        ),
      )
    expect(found).toEqual([])
  })
})
