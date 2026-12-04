import { readFileSync, readdirSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import { type LibraryMaterial, materialLibrary } from "../packages/contracts/src/index.ts"
import { stripComments, walk } from "./source-scan"

// A test that names a library material reads that material's strength from the library. A copied
// number goes stale silently when the library's values change, as 6061-T6's did from 276 MPa
// (typical) to 241 MPa (design minimum), and the test then checks the old material.

const ROOT = join(import.meta.dirname, "..")
const TEST_FILE = /\.(test\.)?tsx?$/

/** Values the library once gave, before it moved to design minimums. */
const RETIRED_YIELDS: Partial<Record<string, readonly number[]>> = {
  "al-6061-t6": [276],
  "al-7075-t6": [503],
  "al-7075-t651": [503],
}

/**
 * The yields a test must not write as numbers once it names `m`. Below 100 MPa (the plastics) a
 * yield is too like an everyday number (40, 45) to tell apart.
 */
const yieldsOf = (m: LibraryMaterial): readonly number[] =>
  [...(m.yield === null ? [] : [m.yield]), ...(RETIRED_YIELDS[m.id] ?? [])].filter((y) => y >= 100)

/** How a test names a material: its id as a string, or its name without the parenthesised detail. */
const namesOf = (m: LibraryMaterial): readonly string[] => [
  `"${m.id}"`,
  `'${m.id}'`,
  m.name.replace(/ \(.*\)$/, ""),
]

const NUMBER = /(?<![\w.])\d+(?:\.\d+)?(?![\w.])/g

/** "file:line: text" for each number in `code` within half a unit of a yield of a named material. */
export function findings(file: string, code: string): string[] {
  const named = Object.values(materialLibrary).filter((m) =>
    namesOf(m).some((n) => code.includes(n)),
  )
  const yields = named.flatMap(yieldsOf)
  if (yields.length === 0) return []
  return code
    .split("\n")
    .flatMap((line, n) =>
      [...line.matchAll(NUMBER)].some((x) => yields.some((y) => Math.abs(Number(x[0]) - y) < 0.5))
        ? [`${file}:${n + 1}: ${line.trim().slice(0, 120)}`]
        : [],
    )
}

const testFiles = () =>
  ["apps", "packages"]
    .flatMap((parent) => readdirSync(join(ROOT, parent)).map((d) => join(ROOT, parent, d, "test")))
    .flatMap(walk)
    .filter((f) => TEST_FILE.test(f))

describe("material numbers in tests", () => {
  it("catches a yield copied into a test that names the material", () => {
    expect(findings("t.ts", 'assign("al-6061-t6")\nexpect(sf).toBeCloseTo(276 / vm)')).toEqual([
      "t.ts:2: expect(sf).toBeCloseTo(276 / vm)",
    ])
    expect(findings("t.ts", '"Aluminium 6061-T6", yield: 241.3')).toHaveLength(1)
    // Other numbers, and the same number with no material named, are fine.
    expect(findings("t.ts", 'assign("al-6061-t6")\nconst size = 2.76')).toEqual([])
    expect(findings("t.ts", "limits: { yield: 276 }")).toEqual([])
  })

  it("reads yields from the library in every test that names a library material", () => {
    const found = testFiles().flatMap((f) =>
      findings(relative(ROOT, f), stripComments(readFileSync(f, "utf8"))),
    )
    expect(found).toEqual([])
  })
})
