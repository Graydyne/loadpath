import { readFileSync, readdirSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import { stripComments, walk } from "./source-scan"

// A command shown in text (an error's fix, a problem's fix, a tool description) is written by
// `commandText` in packages/contracts/src/fix.ts from a typed command, never as a JSON literal
// by hand: a literal can name a field or value the command does not take, and nothing checks it.
// Tests may still assert on the rendered text. This becomes an oxlint rule in wave 4.

const ROOT = join(import.meta.dirname, "..")
const CODE = /\.(ts|tsx|js|mjs|cjs)$/
/** `{"cmd"`, `{ "cmd"`, `{\"cmd\"` and `{'cmd'` written into a string. */
const LITERAL = /\{\s*\\?["']cmd\\?["']/

const sourceFiles = (): string[] =>
  ["apps", "packages"]
    .flatMap((parent) => readdirSync(join(ROOT, parent)).map((d) => join(ROOT, parent, d, "src")))
    .concat([join(ROOT, "benchmarks", "src"), join(ROOT, "evals", "src")])
    .flatMap(walk)
    .filter((f) => CODE.test(f))

const literals = (files: readonly string[]): string[] =>
  files.flatMap((f) =>
    stripComments(readFileSync(f, "utf8"))
      .split("\n")
      .flatMap((line, n) =>
        LITERAL.test(line) ? [`${relative(ROOT, f)}:${n + 1}: ${line.trim().slice(0, 120)}`] : [],
      ),
  )

describe("command JSON in text", () => {
  it("finds a hand-written command", () => {
    expect(LITERAL.test(`'Run {"cmd": "geometry.query"} first.'`)).toBe(true)
    expect(LITERAL.test('`[{ "cmd": "study.run" }]`')).toBe(true)
    expect(LITERAL.test('commandText({ cmd: "study.run" })')).toBe(false)
  })

  it("is never written by hand in apps, packages, benchmarks or evals sources", () => {
    expect(literals(sourceFiles())).toEqual([])
  })
})
