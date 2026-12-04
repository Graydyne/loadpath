import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"

// Layout audit A2/A5: an error line inserted under a field pushed every field below it, and OK
// with them, by 23-42px. An error is shown only on the line `ErrorLine` keeps for it (FieldRow's
// `error`), which takes its height whether or not there is an error. So nothing else may draw
// shadcn's FieldError, which appears from nothing.
const SRC = join(import.meta.dirname, "../src")
const files = (d: string): string[] =>
  readdirSync(d).flatMap((n) => {
    const p = join(d, n)
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) ? [p] : []
  })

const ALLOWED = new Set(["components/ui/field.tsx", "components/common/FieldRow.tsx"])

describe("error lines", () => {
  it("are drawn only by the reserved ErrorLine", () => {
    const hits = files(SRC)
      .map((f) => relative(SRC, f))
      .filter((f) => !ALLOWED.has(f))
      .filter((f) => /\bFieldError\b/.test(readFileSync(join(SRC, f), "utf8")))
    expect(hits, "use FieldRow's `error` or ErrorLine, which keep the line").toEqual([])
  })
})
