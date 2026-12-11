import { VersionSchema } from "@loadpath/contracts"
import { tempDir } from "@loadpath/temp/testing"
import { Result, Schema } from "effect"
import { beforeAll, describe, expect, it } from "vitest"
import { loadCases } from "../src/cases.ts"
import {
  type FrozenFile,
  type FrozenTools,
  bless,
  judgeDrift,
  loadFrozen,
  viewFor,
} from "../src/frozen.ts"
import { frozenQuantities } from "../src/run.ts"
import { type SupportedResult, runSuite } from "../src/suite.ts"

/*
 * Frozen values catch what the reference tolerance cannot: a result that moves 0.5 % is still
 * well inside a 2 % tolerance, so only its frozen value says it moved. The bar in axial tension is
 * solved for real on its reference mesh, against a frozen file seeded 0.5 % off.
 */

const PLATFORM = "test-arm64"
const version = Schema.decodeSync(VersionSchema)
const TOOLS: FrozenTools = {
  ccx: null,
  linearSolver: "pastix",
  gmsh: version("4.13.1"),
  occ: version("7.8.1"),
}

const committed = loadFrozen()
if (Result.isFailure(committed)) throw new Error(committed.failure)

/** The committed band, with this test's platform frozen at `values`. */
const seeded = (values: Record<string, number>): FrozenFile => ({
  ...committed.success,
  platforms: {
    [PLATFORM]: {
      cases: { "axial-bar": { frozen: "2026-01-01", tools: TOOLS, values } },
      samples: {},
    },
  },
  history: [],
})

let solved: SupportedResult

beforeAll(async () => {
  const cases = loadCases()
  if (Result.isFailure(cases)) throw new Error(cases.failure)
  const bar = cases.success.filter((c) => c.id === "axial-bar")
  const reference = bar[0]?.status === "supported" ? bar[0].checks : []
  // 0.5 % above the closed form, which the solve matches to a few parts per million.
  const off = Object.fromEntries(reference.map((c) => [c.id, c.reference.value * 1.005]))
  const result = await runSuite(bar, {
    mode: "reference",
    concurrency: 1,
    crossChecks: false,
    calculixTests: null,
    frozen: viewFor(seeded(off), PLATFORM),
    runsDir: tempDir("loadpath-bench-frozen-"),
  })
  const c = result.cases[0]
  if (c?.status !== "supported") throw new Error("axial-bar did not run")
  solved = c
})

describe("a result 0.5 % off its frozen value", () => {
  it("is within its reference tolerance", () => {
    for (const check of solved.runs.at(-1)?.checks ?? []) expect(check.pass).toBe(true)
  })

  it("fails the case, saying how far it drifted and how to bless it", () => {
    expect(solved.pass).toBe(false)
    expect(solved.drift?.rows.map((r) => r.pass)).toEqual([false, false])
    for (const r of solved.drift?.rows ?? []) expect(r.drift).toBeCloseTo(-0.005 / 1.005, 4)
    expect(solved.reasons.join(" ")).toContain("elongation:")
    expect(solved.reasons.join(" ")).toMatch(/drifted −0\.49\d % from its frozen/)
    expect(solved.reasons.at(-1)).toContain(
      `run bun run bench:bless axial-bar --reason "…" on ${PLATFORM}`,
    )
  })
})

/** What the solve read, by check. */
const computed = () =>
  Object.fromEntries(
    (solved.runs.at(-1)?.checks ?? []).map((c) => [c.id, c.computed ?? Number.NaN]),
  )

/** The elongation alone, at `value`. */
const at = (value: number | null) => [{ check: "elongation", value }]

describe("blessing", () => {
  it("freezes the new values with the reason in the history, and the result then holds", () => {
    const before = seeded(
      Object.fromEntries(Object.entries(computed()).map(([k, v]) => [k, v * 1.005])),
    )
    const after = bless(before, {
      platform: PLATFORM,
      at: "2026-12-10",
      reason: "Seeded 0.5 % off in a test; the solve is right",
      tools: TOOLS,
      blessed: [{ group: "cases", id: "axial-bar", values: computed() }],
    })
    if (Result.isFailure(after)) throw new Error(after.failure)
    expect(after.success.platforms[PLATFORM]?.cases["axial-bar"]?.values).toEqual(computed())
    expect(after.success.history).toEqual([
      {
        at: "2026-12-10",
        platform: PLATFORM,
        reason: "Seeded 0.5 % off in a test; the solve is right",
        tools: TOOLS,
        changes: Object.entries(computed()).map(([check, to]) => ({
          id: "axial-bar",
          check,
          from: to * 1.005,
          to,
        })),
      },
    ])
    const again = judgeDrift(
      viewFor(after.success, PLATFORM),
      "cases",
      "axial-bar",
      Object.entries(computed()).map(([check, value]) => ({ check, value })),
      TOOLS,
    )
    expect(again?.reasons).toEqual([])
  })

  it("refuses without a reason worth reading", () => {
    const refused = bless(seeded({ elongation: 1 }), {
      platform: PLATFORM,
      at: "2026-12-10",
      reason: "  update ",
      tools: TOOLS,
      blessed: [{ group: "cases", id: "axial-bar", values: computed() }],
    })
    expect(Result.isFailure(refused)).toBe(true)
  })
})

describe("judging drift", () => {
  const view = viewFor(seeded({ elongation: 1 }), PLATFORM)

  it("passes inside the band and fails just outside it", () => {
    expect(judgeDrift(view, "cases", "axial-bar", at(1 + view.band / 2), TOOLS)?.reasons).toEqual(
      [],
    )
    // One unit of the sixth significant digit of 1 is 1e-5: the band cannot be tighter.
    expect(judgeDrift(view, "cases", "axial-bar", at(1.00002), TOOLS)?.reasons).toHaveLength(1)
  })

  it("lets a value read from CalculiX's print move by its last printed digit, and no more", () => {
    // ccx-beam-tension's elongation, printed as 3.79533E-05: once a full bench printed 3.79534E-05.
    const printed = viewFor(seeded({ elongation: 3.79533e-5 }), PLATFORM)
    expect(printed.band).toBeLessThan(1e-10 / 3.79533e-5)
    expect(judgeDrift(printed, "cases", "axial-bar", at(3.79534e-5), TOOLS)?.reasons).toEqual([])
    expect(judgeDrift(printed, "cases", "axial-bar", at(3.79532e-5), TOOLS)?.reasons).toEqual([])
    expect(judgeDrift(printed, "cases", "axial-bar", at(3.79535e-5), TOOLS)?.reasons).toHaveLength(
      1,
    )
    // At the top of a decade one printed digit is a smaller share of the value: still one digit.
    const high = viewFor(seeded({ elongation: 9.99998 }), PLATFORM)
    expect(judgeDrift(high, "cases", "axial-bar", at(9.99999), TOOLS)?.reasons).toEqual([])
    expect(judgeDrift(high, "cases", "axial-bar", at(10.0001), TOOLS)?.reasons).toHaveLength(1)
  })

  it("freezes each point of a check along a path, not the worst point's value", () => {
    // lame-cylinder's wall: the errors are nearly tied, so the worst point can move between runs.
    const along = {
      id: "hoop-stress-through-wall",
      quantity: "Hoop stress through the wall, worst of 3 points (MPa)",
      kind: "stress" as const,
      reference: 92.5,
      computed: 92.5,
      error: 0.001,
      tolerance: 0.05,
      pass: true,
      note: null,
      points: [166.7, 126.07, 92.5],
    }
    const probe = { ...along, id: "radial-displacement-bore", computed: 0.0468253 }
    const { points: _, ...plain } = probe
    expect(frozenQuantities([along, plain])).toEqual([
      { check: "hoop-stress-through-wall@1", value: 166.7 },
      { check: "hoop-stress-through-wall@2", value: 126.07 },
      { check: "hoop-stress-through-wall@3", value: 92.5 },
      { check: "radial-displacement-bore", value: 0.0468253 },
    ])
  })

  it("does not judge a platform with no frozen values: the reference tolerance is the check there", () => {
    expect(judgeDrift(viewFor(seeded({}), "other-x64"), "cases", "axial-bar", at(2), TOOLS)).toBe(
      null,
    )
  })

  it("fails a case with no frozen values on a platform that has some", () => {
    expect(judgeDrift(view, "cases", "lame-cylinder", at(1), TOOLS)?.reasons).toEqual([
      `no frozen values on ${PLATFORM}; freeze them with bun run bench:bless lame-cylinder --reason "…"`,
    ])
  })

  it("says the tools changed when they did", () => {
    const moved = judgeDrift(view, "cases", "axial-bar", at(1.01), {
      ...TOOLS,
      ccx: version("2.23"),
    })
    expect(moved?.reasons.join(" ")).toContain(
      "The tools changed since they were frozen on 2026-01-01",
    )
  })
})
