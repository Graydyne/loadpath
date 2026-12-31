import { readFileSync } from "node:fs"
import { join } from "node:path"
import type { StaticSummary } from "@loadpath/contracts"
import { beforeAll, describe, expect, it } from "vitest"
import { example, newSession, ok, solve } from "./helpers.ts"
import { Schema } from "effect"

/*
 * The L-bracket listed one singularity twice, "the edge of hole1 on the top of the base"
 * and "the top of the base, next to hole1", with the same numbers (one peak, found once from the
 * hole's sharp edge and once from the bolt support's boundary), and named the weakest spot with
 * the second phrase, so the verdict seemed to point into a region the results leave out.
 */

const PINS = Schema.decodeSync(
  Schema.fromJsonString(
    Schema.Struct({
      tolerance: Schema.Struct({ relative: Schema.Finite }),
      samples: Schema.Array(
        Schema.Struct({
          sample: Schema.String,
          setup: Schema.Array(Schema.Unknown),
          safetyFactor: Schema.Finite,
          vonMises: Schema.Finite,
        }),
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

/** How far a value is from its pin, as a share of the pin. */
const off = (value: number | null, pin: number | undefined) =>
  Math.abs((value ?? NaN) / (pin ?? NaN) - 1)

let summary: StaticSummary
beforeAll(async () => {
  if (bracket === undefined) throw new Error("the L-bracket's pinned verdict")
  const session = newSession()
  await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
  await ok(session, { cmd: "study.apply", commands: bracket.setup })
  summary = await solve(session)
}, 600_000)

describe("the L-bracket's singular regions", () => {
  it("lists each singular peak once", () => {
    const peaks = summary.singularities.map(
      (s) => `${s.stress?.first.toFixed(3)}→${s.stress?.refined.toFixed(3)}`,
    )
    expect(new Set(peaks).size, JSON.stringify(summary.singularities)).toBe(peaks.length)
    const regions = summary.singularities.map((s) => s.region)
    expect(new Set(regions).size).toBe(regions.length)
  })

  it("names the weakest spot apart from every region it leaves out", () => {
    const weakest = summary.peaks.governing?.region
    expect(weakest).toBeDefined()
    for (const s of summary.singularities) expect(weakest).not.toBe(s.region)
    for (const s of summary.singularities) expect(summary.verdict.detail).not.toContain(s.region)
  })

  // Within the pins' own cross-platform tolerance: Linux x64 meshes the part a little differently
  // and reads 4.4157 (docs/RESULTS-METHOD.md, Ties). The Mac's digits are held, far tighter, by its
  // frozen values (benchmarks/test/sample-verdicts.test.ts).
  it("keeps its pinned verdict", () => {
    const { relative } = PINS.tolerance
    expect(off(summary.peaks.safetyFactor.min, bracket?.safetyFactor)).toBeLessThan(relative)
    expect(off(summary.peaks.vonMises.value, bracket?.vonMises)).toBeLessThan(relative)
  })
})
