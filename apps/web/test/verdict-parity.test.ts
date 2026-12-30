import { type StaticSummary, materialLibrary, parseQuantity } from "@loadpath/contracts"
import type { StaticCriteria } from "@loadpath/study"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
// The in-browser mock must say the same verdict as the server for the same numbers, so this runs
// the real session through the server's test helpers.
import { judge } from "../src/client/mock/solve.ts"
import { example, newSession, ok, solve } from "../../server/test/helpers.ts"

const solved = async (criteria: Record<string, unknown>, load: string) => {
  const session = newSession()
  await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
  await ok(session, {
    cmd: "selection.name",
    name: "holes.mount",
    target: { query: { kind: "hole", normal: "+Z" } },
  })
  await ok(session, { cmd: "material.assign", material: "al-6061-t6" })
  await ok(session, { cmd: "support.add", kind: "fixed", target: "holes.mount[*]" })
  await ok(session, {
    cmd: "load.add",
    kind: "force",
    target: "face.top",
    value: load,
    direction: "-Z",
  })
  await ok(session, { cmd: "mesh.set", size: "4 mm" })
  if (Object.keys(criteria).length > 0) await ok(session, { cmd: "study.set", ...criteria })
  return await solve(session)
}

const ORIGIN = [0, 0, 0] as const

/** The mock's verdict for the server's numbers. */
const mockVerdict = (summary: StaticSummary, criteria: StaticCriteria) => {
  const vm = summary.peaks.vonMises
  const d = summary.peaks.displacement
  const weakest = summary.peaks.governing
  if (vm.value === null || d.value === null || weakest === null)
    throw new Error("expected trusted peaks")
  return judge({
    criteria,
    material: materialLibrary["al-6061-t6"],
    trustedPeak: vm.value,
    weakest,
    dispPeak: d.value,
    partSize: 78,
    dispAt: d.at,
    dispRegion: d.region,
    vmMin: { value: 0, at: ORIGIN, region: "" },
    dispMin: { value: 0, at: ORIGIN, region: "" },
    belowTarget: summary.peaks.safetyFactor.belowTarget ?? 0,
    singularities: [],
    reactions: [],
    applied: [0, 0, 0],
    mesh: summary.mesh,
    run: summary.run,
    eqErrPct: 0,
  }).verdict
}

describe("the web mock and the server give the same verdict for the same summary", () => {
  for (const [outcome, load, criteria] of [
    ["unchecked", "500 N", {}],
    ["holds", "500 N", { targetSafetyFactor: 2 }],
    ["fails", "500 N", { targetSafetyFactor: 50, maxDisplacement: "0.01 mm" }],
    ["fails", "500 N", { targetSafetyFactor: 1.1, maxDisplacement: "0.01 mm" }],
    ["yields", "10000 N", { targetSafetyFactor: 2 }],
  ] as const) {
    it(`${outcome}: ${JSON.stringify(criteria)} under ${load}`, async () => {
      const summary = await solved(criteria, load)
      expect(summary.verdict.outcome).toBe(outcome)
      const mock = mockVerdict(summary, {
        targetSafetyFactor: "targetSafetyFactor" in criteria ? criteria.targetSafetyFactor : null,
        maxDisplacement:
          "maxDisplacement" in criteria
            ? Result.getOrThrow(parseQuantity(criteria.maxDisplacement, "length"))
            : null,
        noSeparation: null,
      })
      expect({ outcome: mock.outcome, headline: mock.headline, pass: mock.pass }).toEqual({
        outcome: summary.verdict.outcome,
        headline: summary.verdict.headline,
        pass: summary.verdict.pass,
      })
    }, 120_000)
  }
})
