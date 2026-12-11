import { readFileSync, readdirSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import { stripComments, walk } from "./source-scan"

// What a load, fixture, connection, connector or thermal kind does is said once per layer, in that
// kind's own file (contracts/src/commands/<family>/<kind>.ts, study/src/kinds/, the server's
// pipeline/request/, the solver adapter's parts/, the web's lib/kinds/), assembled by tables keyed
// by the kind list (docs/specs/loads-elements-results/00-prep-kind-registries.md). Code elsewhere
// asks the table, so the lane that builds a kind edits its files and no stray `if` elsewhere.

const ROOT = join(import.meta.dirname, "..")
const CODE = /\.(ts|tsx)$/
/** Per-kind folders, and the family files that assemble their tables. */
const KIND_HOME = /\/(kinds|loads|supports|contacts|connectors|thermals)\//

/** Kinds declared ahead of their build: no code outside their own files may branch on them. */
const PLANNED =
  "(?:torque|centrifugal|mass|components|symmetry|elastic|bonded|shrinkFit|spring|rigid|bolt|pin)"
/** Kinds this build applies. */
const BUILT =
  "(?:force|pressure|gravity|bearing|remote|fixed|sliding|pinned|convection|heatFlux|heatPower|radiation)"

const switchOn = (kinds: string) =>
  new RegExp(
    [
      `\\bcase\\s+["']${kinds}["']\\s*:`,
      `\\bkind\\s*[!=]==?\\s*["']${kinds}["']`,
      `["']${kinds}["']\\s*[!=]==?\\s*[\\w.?]*\\bkind\\b`,
    ].join("|"),
  )

const sourceFiles = (): string[] =>
  ["apps", "packages"]
    .flatMap((parent) => readdirSync(join(ROOT, parent)).map((d) => join(ROOT, parent, d, "src")))
    .concat([join(ROOT, "benchmarks", "src"), join(ROOT, "evals", "src")])
    .flatMap(walk)
    .filter((f) => CODE.test(f) && !KIND_HOME.test(f))

const matches = (files: readonly string[], pattern: RegExp): string[] =>
  files.flatMap((f) =>
    stripComments(readFileSync(f, "utf8"))
      .split("\n")
      .flatMap((line, n) =>
        pattern.test(line) ? [`${relative(ROOT, f)}:${n + 1}: ${line.trim().slice(0, 120)}`] : [],
      ),
  )

describe("switching on a setup kind", () => {
  it("finds a comparison or case on a kind", () => {
    const planned = switchOn(PLANNED)
    expect(planned.test(`case "torque":`)).toBe(true)
    expect(planned.test(`if (c.kind === "bolt") {`)).toBe(true)
    expect(planned.test(`"spring" !== item.command.kind`)).toBe(true)
    expect(planned.test(`LOAD_STUDY[c.kind].title`)).toBe(false)
    expect(planned.test(`{ kind: "torque", value }`)).toBe(false)
  })

  it("never happens on a planned kind outside its own files", () => {
    expect(matches(sourceFiles(), switchOn(PLANNED))).toEqual([])
  })

  // The last legacy files (the solver's adapter, expectations, the panels, the demo solver, the
  // benchmark and eval checks) moved into their kinds' files; none may come back.
  it("never happens on a built kind outside its own files", () => {
    expect(matches(sourceFiles(), switchOn(BUILT))).toEqual([])
  })
})
