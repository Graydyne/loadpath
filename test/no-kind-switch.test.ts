import { readFileSync, readdirSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import { stripComments, walk } from "./source-scan"

// What an analysis type does is said once per layer, in that layer's table keyed by the type
// (docs/PARITY.md section 4). Code elsewhere asks the table (`matchAnalysis`, `matchSummary`,
// `staticResultsOf`, `stressCriteriaOf`), so a new type cannot be half-supported: every table
// fails to compile until it has the type's entry, and no stray `if` keeps the old behaviour.

const ROOT = join(import.meta.dirname, "..")
const CODE = /\.(ts|tsx)$/

/** The one file per layer that may name analysis types in its logic. */
const TABLES = new Set([
  "packages/contracts/src/analysis.ts",
  "packages/contracts/src/results.ts",
  "packages/study/src/analysis-kinds.ts",
  "packages/solver-calculix/src/steps.ts",
  "apps/server/src/pipeline/kinds.ts",
  "packages/report/src/analysis-sections.ts",
  "packages/text/src/analysis-text.ts",
  "apps/web/src/lib/analysis-kinds.ts",
])

const TYPE = `(?:static|modal|buckling|thermal|thermalStress)`
/** `case "modal":`, `x.type === "thermal"`, `analysis !== 'static'`, `"buckling" === s.analysis`. */
const SWITCH = new RegExp(
  [
    `\\bcase\\s+["']${TYPE}["']\\s*:`,
    `\\b(?:analysis|type)\\s*[!=]==?\\s*["']${TYPE}["']`,
    `["']${TYPE}["']\\s*[!=]==?\\s*[\\w.?]*\\b(?:analysis|type)\\b`,
  ].join("|"),
)

const sourceFiles = (): string[] =>
  ["apps", "packages"]
    .flatMap((parent) => readdirSync(join(ROOT, parent)).map((d) => join(ROOT, parent, d, "src")))
    .concat([join(ROOT, "benchmarks", "src"), join(ROOT, "evals", "src")])
    .flatMap(walk)
    .filter((f) => CODE.test(f) && !TABLES.has(relative(ROOT, f)))

const switches = (files: readonly string[]): string[] =>
  files.flatMap((f) =>
    stripComments(readFileSync(f, "utf8"))
      .split("\n")
      .flatMap((line, n) =>
        SWITCH.test(line) ? [`${relative(ROOT, f)}:${n + 1}: ${line.trim().slice(0, 120)}`] : [],
      ),
  )

describe("switching on the analysis type", () => {
  it("finds a comparison or case on a type", () => {
    expect(SWITCH.test(`case "modal":`)).toBe(true)
    expect(SWITCH.test(`if (s.analysis === "thermal") {`)).toBe(true)
    expect(SWITCH.test(`study.analysis.type !== "static"`)).toBe(true)
    expect(SWITCH.test(`"buckling" === summary.analysis`)).toBe(true)
    expect(SWITCH.test(`matchSummary(s, SUMMARY_TEXT)`)).toBe(false)
    expect(SWITCH.test(`{ type: "static", criteria }`)).toBe(false)
  })

  it("happens only in the per-layer tables", () => {
    expect(switches(sourceFiles())).toEqual([])
  })

  it("lists only table files that exist", () => {
    const all = new Set(
      ["apps", "packages"]
        .flatMap((p) => readdirSync(join(ROOT, p)).map((d) => join(ROOT, p, d, "src")))
        .flatMap(walk)
        .map((f) => relative(ROOT, f)),
    )
    expect([...TABLES].filter((t) => !all.has(t))).toEqual([])
  })
})
