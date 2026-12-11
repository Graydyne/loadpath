import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { StaticSummary } from "@loadpath/contracts"
import { Schema } from "effect"
import { beforeAll, describe, expect, it } from "vitest"
import { EXAMPLES, example, newSession, ok, solve } from "./helpers.ts"

/*
 * A trusted verdict must not depend on how the mesher happens to number the part. The L-bracket
 * is symmetric: its two bolt holes, and the top and underside of its base beside each, are
 * near-equal hot spots, and which of them a mesh reads highest is rounding. A Linux build of the
 * same Gmsh meshed it a little differently and the check refined different places: 4.3785
 * against 4.4434 on macOS, 1.46 % apart, outside the 1 % cross-platform tolerance.
 * `l-bracket--reordered` is the same solid built from its profile, so Gmsh numbers and meshes it
 * differently on this machine too, which reproduces the difference here (4.5636 against 4.4434
 * before the fix).
 */

const PINS = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      tolerance: Schema.Struct({ relative: Schema.Finite }),
      samples: Schema.Array(
        Schema.Struct({ sample: Schema.String, setup: Schema.Array(Schema.Unknown) }),
      ),
    }),
  ),
)(
  readFileSync(
    join(import.meta.dirname, "..", "..", "..", "benchmarks", "sample-verdicts.json"),
    "utf8",
  ),
)
const bracket = PINS.samples.find((s) => s.sample === "l-bracket")

const solveBracket = async (path: string): Promise<StaticSummary> => {
  if (bracket === undefined) throw new Error("the L-bracket's pinned setup")
  const session = newSession()
  await ok(session, { cmd: "geometry.import", path })
  await ok(session, { cmd: "study.apply", commands: bracket.setup })
  return solve(session)
}

const singularRegions = (s: StaticSummary) => s.singularities.map((g) => g.region).toSorted()

let numbered: StaticSummary
let renumbered: StaticSummary
beforeAll(async () => {
  ;[numbered, renumbered] = await Promise.all([
    solveBracket(example("l-bracket")),
    solveBracket(join(EXAMPLES, "rematch", "l-bracket--reordered.step")),
  ])
}, 600_000)

describe("the L-bracket's verdict, whatever the mesh's numbering", () => {
  it("gives the same safety factor within the cross-platform tolerance", () => {
    const a = numbered.peaks.safetyFactor.min ?? NaN
    const b = renumbered.peaks.safetyFactor.min ?? NaN
    expect(Math.abs(b / a - 1), `${a} and ${b}`).toBeLessThanOrEqual(PINS.tolerance.relative)
  })

  it("finds the same singularities", () => {
    expect(singularRegions(renumbered)).toEqual(singularRegions(numbered))
  })
})
