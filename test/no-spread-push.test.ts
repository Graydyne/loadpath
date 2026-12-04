import { readFileSync, readdirSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import { stripComments, walk } from "./source-scan"

// `out.push(...lines)` passes every element as an argument, and an engine takes only so many
// (about 120k in V8): a fine mesh's deck block overflowed the stack this way and crashed the
// bench. A spread of an array literal (`push(...[a, b])`) is bounded by the code; anything else
// is appended with a loop instead. Spreads inside an array literal (`[...a, ...b]`) are fine.

const ROOT = join(import.meta.dirname, "..")
const CODE = /\.(ts|tsx)$/
const CALL = /\.(?:push|unshift)\(/g

/** The spread operands at the top level of the call whose `(` is at `open`. */
const spreadArgs = (src: string, open: number): string[] => {
  const found: string[] = []
  let depth = 0
  let quote: string | null = null
  for (let i = open; i < src.length; i++) {
    const c = src[i] ?? ""
    if (quote !== null) {
      if (c === "\\") i++
      else if (c === quote) quote = null
      continue
    }
    if (c === '"' || c === "'" || c === "`") quote = c
    else if ("([{".includes(c)) depth++
    else if (")]}".includes(c)) {
      depth--
      if (depth === 0) return found
    } else if (depth === 1 && src.startsWith("...", i)) {
      found.push(src.slice(i + 3, i + 40).trimStart())
      i += 2
    }
  }
  return found
}

/** Each `push(...x)` / `unshift(...x)` whose spread is not an array literal, as `file:line`. */
export const unboundedSpreads = (path: string, src: string): string[] => {
  const code = stripComments(src)
  return [...code.matchAll(CALL)].flatMap((m) => {
    const open = (m.index ?? 0) + m[0].length - 1
    return spreadArgs(code, open).some((arg) => !arg.startsWith("["))
      ? [`${path}:${code.slice(0, open).split("\n").length}`]
      : []
  })
}

const sourceFiles = (): string[] =>
  ["apps", "packages"]
    .flatMap((parent) => readdirSync(join(ROOT, parent)).map((d) => join(ROOT, parent, d)))
    .concat([join(ROOT, "benchmarks"), join(ROOT, "evals"), join(ROOT, "test")])
    .flatMap((d) => [...walk(join(d, "src")), ...walk(join(d, "test"))])
    .concat(walk(join(ROOT, "test")))
    .filter((f) => CODE.test(f) && f !== import.meta.filename)

describe("spreading an array into push", () => {
  it("finds a spread of anything but an array literal", () => {
    const found = (s: string) => unboundedSpreads("x.ts", s).length
    expect(found("out.push(...lines)")).toBe(1)
    expect(found('out.push("*STEP", ...block(input))')).toBe(1)
    expect(found("out.unshift(...head)")).toBe(1)
    expect(found("out.push(...[a, b])")).toBe(0)
    expect(found("out.push({ ...o, name })")).toBe(0)
    expect(found("out.push([...a, ...b])")).toBe(0)
    expect(found("out.push(f(...args))")).toBe(0)
  })

  it("never happens in apps, packages, benchmarks, evals or tests", () => {
    const files = [...new Set(sourceFiles())]
    expect(
      files.flatMap((f) => unboundedSpreads(relative(ROOT, f), readFileSync(f, "utf8"))),
    ).toEqual([])
  })
})
