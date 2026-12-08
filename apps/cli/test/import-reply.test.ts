import { spawnSync } from "node:child_process"
import { existsSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { Schema } from "effect"
import { describe, expect, it } from "vitest"

/*
 * What the reply to geometry.import tells an agent beyond the faces: a part whose size suggests
 * a units mistake (never for a real sample part or benchmark case), and bodies that touched and
 * were joined into one solid.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..")
const BIN = join(ROOT, "apps", "cli", "bin", "loadpath.js")
const EXAMPLES = join(ROOT, "examples")
const CASES = join(ROOT, "benchmarks", "cases")

const stepsIn = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? stepsIn(join(dir, e.name))
      : /\.(step|stp)$/i.test(e.name)
        ? [join(dir, e.name)]
        : [],
  )

const readSteps = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({ steps: Schema.Array(Schema.Struct({ result: Schema.String })) }),
  ),
)

/** The reply to importing each file in turn, as `loadpath run --json` gives it. */
const importReplies = (paths: readonly string[]): string[] => {
  const dir = tempDir("loadpath-import-reply-")
  const script = join(dir, "imports.json")
  writeFileSync(script, JSON.stringify(paths.map((path) => ({ cmd: "geometry.import", path }))))
  const r = spawnSync(process.execPath, [BIN, "run", script, "--json"], {
    encoding: "utf8",
    timeout: 600_000,
  })
  expect(r.status, r.stderr).toBe(0)
  return readSteps(r.stdout).steps.map((s) => s.result)
}

const SIZE_WARNING = /across its bounding box, likely/

describe("the geometry.import reply", () => {
  it("never calls a sample part or benchmark case implausibly sized", () => {
    const parts = [
      ...stepsIn(EXAMPLES),
      ...readdirSync(CASES)
        .map((c) => join(CASES, c, "part.step"))
        .filter(existsSync),
    ]
    expect(parts.length).toBeGreaterThan(30)
    const replies = importReplies(parts)
    expect(replies).toHaveLength(parts.length)
    const flagged = parts.filter((_, i) => SIZE_WARNING.test(replies[i] ?? ""))
    expect(flagged).toEqual([])
  }, 600_000)

  it("warns, naming the size and the likely cause, for a part that read 1,000× too small", () => {
    // The 100 mm cantilever written in metres with no unit: 0.1 x 0.01 x 0.01 as mm.
    const [reply] = importReplies([
      join(import.meta.dirname, "fixtures", "cantilever-in-metres.step"),
    ])
    expect(reply).toMatch(SIZE_WARNING)
    expect(reply).toMatch(/0\.101 mm across its bounding box, likely 1,000× too small/)
    expect(reply).toMatch(/was it exported in metres\?/)
  }, 120_000)

  it("says when touching bodies were joined into one solid, and only then", () => {
    const [stacked, single] = importReplies([
      join(EXAMPLES, "stacked-blocks.step"),
      join(EXAMPLES, "l-bracket.step"),
    ])
    expect(stacked).toContain(
      "2 bodies touched and were joined into one solid; they act as bonded.",
    )
    expect(single).not.toMatch(/joined/)
  }, 120_000)
})
