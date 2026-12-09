import { readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import { stripComments, walk } from "./source-scan"

// A check on a direction someone types takes its tolerance from DIRECTION_INPUT_TOLERANCES
// (packages/contracts/src/direction-tolerance.ts), each looser than the precision replies print
// directions at (packages/contracts/test/direction-precision.test.ts). The solver's own float-noise
// tolerance on a bearing load's axial share, BEARING_AXIAL_TOLERANCE (1e-4), is far tighter than
// that: the study once refused typed directions with it, so an axis copied from geometry.query
// could never give a valid bearing load. It stays in the solver, which gets directions the study
// has already turned square.

const ROOT = join(import.meta.dirname, "..")
const CODE = /\.(ts|tsx)$/
const SRC = /(^|\/)src\//

/** Where the solver's tolerance may be named: where it is defined, and the solver. */
const ALLOWED = [/^packages\/contracts\/src\/bearing\.ts$/, /^packages\/solver-calculix\/src\//]

const STRICT = /\bBEARING_AXIAL_TOLERANCE\b/g

/** Each use of the solver's tolerance in `src`, as `file:line`. */
export const strictUses = (file: string, src: string): string[] => {
  const code = stripComments(src)
  return [...code.matchAll(STRICT)].map(
    (m) => `${file}:${code.slice(0, m.index).split("\n").length}`,
  )
}

describe("typed directions are checked with a tolerance looser than they print", () => {
  it("finds the solver's tolerance in code, and not in a comment", () => {
    expect(strictUses("a.ts", "if (x > BEARING_AXIAL_TOLERANCE) return")).toEqual(["a.ts:1"])
    expect(strictUses("a.ts", "// BEARING_AXIAL_TOLERANCE is the solver's")).toEqual([])
  })

  it("keeps the solver's float-noise tolerance in the solver", () => {
    const files = ["apps", "packages"]
      .flatMap((dir) => walk(join(ROOT, dir)))
      .map((f) => relative(ROOT, f))
      .filter((f) => CODE.test(f) && SRC.test(f) && !ALLOWED.some((a) => a.test(f)))
    expect(files.length).toBeGreaterThan(500)
    expect(files.flatMap((f) => strictUses(f, readFileSync(join(ROOT, f), "utf8")))).toEqual([])
  })
})
