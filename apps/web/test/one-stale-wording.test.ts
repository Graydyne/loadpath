import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"

// Audit #8: the card said "changed since this run" while the server said "changed after this run";
// both copies existed. The wording lives once, in study's verdict model (STALE_CHANGED).
const ROOT = join(__dirname, "../../..")
const DIRS = [
  "apps/web/src",
  "packages/session-core/src",
  "packages/study/src",
  "packages/report/src",
  "server/src",
]
const HOME = "packages/study/src/verdict.ts"

const files = (dir: string): string[] => {
  let out: string[] = []
  let names: string[] = []
  try {
    names = readdirSync(dir)
  } catch {
    return out
  }
  for (const n of names) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) out = out.concat(files(p))
    else if (/\.tsx?$/.test(n)) out.push(p)
  }
  return out
}

/** Literals saying the study changed after or since a run, outside the verdict model. */
export const staleCopiesIn = (text: string): string[] =>
  [...text.matchAll(/["'`][^"'`\n]*changed (?:after|since) (?:this|the) run[^"'`\n]*["'`]/gi)].map(
    (m) => m[0],
  )

describe("the out-of-date wording", () => {
  it("is caught when written out", () => {
    expect(staleCopiesIn('reason ?? "The study changed after this run."')).toHaveLength(1)
    expect(staleCopiesIn("// it changed after this run")).toHaveLength(0)
  })

  it("is written once, in study's verdict model", () => {
    const hits = DIRS.flatMap((d) => files(join(ROOT, d)))
      .filter((f) => !f.endsWith(HOME))
      .flatMap((f) => staleCopiesIn(readFileSync(f, "utf8")).map((h) => `${f}: ${h}`))
    expect(hits).toEqual([])
  })
})
