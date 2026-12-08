import { readFileSync, readdirSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import { stripComments, walk } from "./source-scan"

// History sentences (undo, redo, the activity feed) take PlainText (packages/text/src/plain.ts),
// so the compiler refuses a raw id where words belong: a set name, a handle, an item id. That
// holds only while PlainText is made in the few modules that turn study values into words, never
// next to the code that holds an id. PlaceName (places.ts) is PlainText too, so it is held to its
// own module the same way.

const ROOT = join(import.meta.dirname, "..")
const CODE = /\.(ts|tsx)$/

/** Where each maker may be used: `plainText(…)` and the casts that skip it. */
const MAKERS: readonly { readonly pattern: RegExp; readonly allowed: readonly string[] }[] = [
  {
    pattern: /\bplainText\b|\bas PlainText\b/,
    allowed: [
      "packages/text/src/plain.ts",
      "packages/text/src/index.ts",
      "packages/study/src/describe.ts",
    ],
  },
  { pattern: /\bas PlaceName\b/, allowed: ["packages/study/src/places.ts"] },
]

const sourceFiles = (): string[] =>
  ["apps", "packages"]
    .flatMap((parent) => readdirSync(join(ROOT, parent)).map((d) => join(ROOT, parent, d, "src")))
    .flatMap(walk)
    .filter((f) => CODE.test(f))

const misuses = (files: readonly string[]): string[] =>
  files.flatMap((f) => {
    const path = relative(ROOT, f)
    return stripComments(readFileSync(f, "utf8"))
      .split("\n")
      .flatMap((line, n) =>
        MAKERS.some(({ pattern, allowed }) => pattern.test(line) && !allowed.includes(path))
          ? [`${path}:${n + 1}: ${line.trim().slice(0, 120)}`]
          : [],
      )
  })

describe("plain text for people", () => {
  it("finds a maker", () => {
    expect(MAKERS[0]?.pattern.test("what: plainText(item.id),")).toBe(true)
    expect(MAKERS[0]?.pattern.test("place: item.id as PlainText,")).toBe(true)
    expect(MAKERS[1]?.pattern.test('words: "hole1" as PlaceName')).toBe(true)
    expect(MAKERS[0]?.pattern.test("place: setPlace(set, words),")).toBe(false)
  })

  it("is made only where study values become words", () => {
    expect(misuses(sourceFiles())).toEqual([])
  })
})
