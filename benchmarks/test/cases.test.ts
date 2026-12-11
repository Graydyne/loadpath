import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { CASES_DIR, TOLERANCE, loadCase, loadCases } from "../src/cases.ts"
import { evaluateReference } from "../src/formulas.ts"

const value = (formula: string, args: Record<string, number>) => {
  const r = evaluateReference({ formula, args })
  if (Result.isFailure(r)) throw new Error(r.failure)
  return r.success.value
}

const caseDir = (json: object) => {
  const root = tempDir("loadpath-bench-case-")
  const dir = join(root, "bad-case")
  mkdirSync(dir)
  writeFileSync(join(dir, "part.step"), "")
  writeFileSync(join(dir, "case.json"), JSON.stringify(json))
  return dir
}

describe("case files", () => {
  it("all decode, with valid command scripts and computable references", () => {
    const cases = loadCases()
    if (Result.isFailure(cases)) throw new Error(cases.failure)
    expect(cases.success.length).toBeGreaterThanOrEqual(10)
    for (const c of cases.success.filter((x) => x.status === "supported")) {
      for (const check of c.checks) {
        expect(check.tolerance).toBe(TOLERANCE[check.kind])
        expect(Number.isFinite(check.reference.value)).toBe(true)
      }
    }
  })

  const base = {
    id: "bad-case",
    tier: 1,
    status: "supported",
    title: "t",
    summary: "s",
    meshSizes: ["2 mm"],
    checks: [
      {
        id: "elongation",
        quantity: "q",
        at: [0, 0, 0],
        field: { displacement: [1, 0, 0] },
        reference: { formula: "axialBarElongation", args: { F: 1, L: 1, A: 1, E: 210000 } },
      },
    ],
  }
  const steel = {
    cmd: "material.assign",
    custom: { name: "s", E: "210 GPa", nu: 0.3, density: "7.85 g/cm^3" },
  }

  it("rejects a script that sets the mesh or runs the study itself", () => {
    const dir = caseDir({
      ...base,
      script: [
        { cmd: "geometry.import", path: "part.step" },
        { cmd: "mesh.set", size: "1 mm" },
      ],
    })
    expect(Result.isFailure(loadCase(dir))).toBe(true)
  })

  it("rejects a reference whose material differs from the solved model", () => {
    const dir = caseDir({
      ...base,
      script: [
        { cmd: "geometry.import", path: "part.step" },
        { ...steel, custom: { ...steel.custom, E: "200 GPa" } },
      ],
    })
    const loaded = loadCase(dir)
    expect(Result.isFailure(loaded) ? loaded.failure : "").toMatch(/argument E/)
  })

  it("rejects a tolerance in the case file: tolerances come from the PRD", () => {
    const dir = caseDir({
      ...base,
      script: [{ cmd: "geometry.import", path: "part.step" }, steel],
      checks: [{ ...base.checks[0], tolerance: 0.5 }],
    })
    expect(Result.isFailure(loadCase(dir))).toBe(true)
  })
})

describe("reference formulas reproduce published tables", () => {
  const E = 210000
  const nu = 0.3
  const D = (h: number) => (E * h ** 3) / (12 * (1 - nu ** 2))

  it("simply supported square plate: α = 0.00406, β = 0.0479 (Timoshenko, Table 8)", () => {
    const [q, a, h] = [1, 100, 1]
    const alpha = (value("ssPlateCentreDeflection", { q, a, h, E, nu }) * D(h)) / (q * a ** 4)
    const beta = (value("ssPlateCentreStress", { q, a, h, nu }) * h ** 2) / 6 / (q * a ** 2)
    expect(alpha).toBeCloseTo(0.00406, 5)
    expect(beta).toBeCloseTo(0.0479, 4)
  })

  it("plate with a hole: Kt tends to 3 for a small hole and is 2.51 (net) at d/W = 0.2", () => {
    expect(value("plateHoleMaxStress", { sigma: 1, d: 1e-6, W: 1 })).toBeCloseTo(3, 4)
    expect(value("plateHoleMaxStress", { sigma: 1, d: 0.2, W: 1 }) * 0.8).toBeCloseTo(2.51, 2)
  })

  it("thin-walled limits: Lamé and sphere hoop stress approach p r / t and p r / 2t", () => {
    const [p, ri, t] = [1, 1000, 1]
    expect(value("lameHoopStress", { p, ri, ro: ri + t, r: ri }) / ((p * ri) / t)).toBeCloseTo(1, 2)
    expect(
      value("thickSphereHoopStress", { p, ri, ro: ri + t, r: ri }) / ((p * ri) / (2 * t)),
    ).toBeCloseTo(1, 2)
  })
})

describe("pending cases", () => {
  // The format benchmarks/README.md documents, for cases written down before their feature.
  const pending = {
    id: "bad-case",
    tier: 2,
    status: "pending",
    title: "Lap joint in friction",
    summary: "Two plates held by friction.",
    reason: "contact with friction",
    checks: [
      {
        id: "slip-load",
        quantity: "Load at first slip (N)",
        kind: "force",
        reference: {
          documented: {
            published: 1.2,
            scale: 1000,
            text: "Slip load",
            source: "A cited manual, test 4",
          },
        },
      },
      {
        id: "elongation",
        quantity: "End displacement (mm)",
        kind: "displacement",
        reference: { formula: "axialBarElongation", args: { F: 1, L: 1, A: 1, E: 210000 } },
      },
    ],
  }

  it("decode with their citations and the tolerance of each quantity's kind", () => {
    const loaded = loadCase(caseDir(pending))
    if (Result.isFailure(loaded)) throw new Error(loaded.failure)
    if (loaded.success.status !== "pending") throw new Error("not pending")
    expect(loaded.success.reason).toBe("contact with friction")
    expect(loaded.success.checks.map((c) => [c.id, c.tolerance, c.reference.value])).toEqual([
      ["slip-load", TOLERANCE.force, 1200],
      [
        "elongation",
        TOLERANCE.displacement,
        value("axialBarElongation", { F: 1, L: 1, A: 1, E: 210000 }),
      ],
    ])
  })

  it("must say what they wait on and what kind each quantity is", () => {
    const { reason: _, ...noReason } = pending
    expect(Result.isFailure(loadCase(caseDir(noReason)))).toBe(true)
    const noKind = { ...pending, checks: [{ ...pending.checks[0], kind: "thickness" }] }
    expect(Result.isFailure(loadCase(caseDir(noKind)))).toBe(true)
  })
})

describe("known failures", () => {
  // The format benchmarks/README.md documents, for cases that run but miss their reference.
  const known = {
    id: "bad-case",
    tier: 2,
    status: "known-failure",
    title: "Bar in tension",
    summary: "A bar pulled at one end.",
    reason: "the mesh is too coarse at the preset",
    grade: "B",
    meshSizes: ["2 mm"],
    script: [
      { cmd: "geometry.import", path: "part.step" },
      {
        cmd: "material.assign",
        custom: { name: "s", E: "210 GPa", nu: 0.3, density: "7.85 g/cm^3" },
      },
    ],
    checks: [
      {
        id: "elongation",
        quantity: "End displacement (mm)",
        at: [0, 0, 0],
        field: { displacement: [1, 0, 0] },
        reference: { formula: "axialBarElongation", args: { F: 1, L: 1, A: 1, E: 210000 } },
      },
    ],
  }

  it("decode as runnable cases that carry their reason and grade", () => {
    const loaded = loadCase(caseDir(known))
    if (Result.isFailure(loaded)) throw new Error(loaded.failure)
    if (loaded.success.status !== "supported") throw new Error("a known failure must run")
    expect(loaded.success.knownFailure).toEqual({
      reason: "the mesh is too coarse at the preset",
      grade: "B",
    })
  })

  it("must say why they fail and how badly", () => {
    const { reason: _, ...noReason } = known
    expect(Result.isFailure(loadCase(caseDir(noReason)))).toBe(true)
    const { grade: __, ...noGrade } = known
    expect(Result.isFailure(loadCase(caseDir(noGrade)))).toBe(true)
    expect(Result.isFailure(loadCase(caseDir({ ...known, reason: "" })))).toBe(true)
    expect(Result.isFailure(loadCase(caseDir({ ...known, grade: "E" })))).toBe(true)
  })

  it("an ordinary case cannot carry a reason or grade", () => {
    expect(Result.isFailure(loadCase(caseDir({ ...known, status: "supported" })))).toBe(true)
  })
})

describe("references read from charts", () => {
  const fillet = { sigma: 100, D: 24, d: 20, r: 2 }
  const peak = {
    id: "bad-case",
    tier: 1,
    status: "supported",
    title: "t",
    summary: "s",
    meshSizes: ["2 mm"],
    script: [{ cmd: "geometry.import", path: "part.step" }],
    checks: [
      {
        id: "fillet-peak",
        quantity: "q",
        over: { query: { kind: "torus" } },
        field: "principalMax",
        reference: { formula: "steppedBarTensionPeak", args: fillet },
      },
    ],
  }

  it("Peterson's shoulder fillet (Pilkey's fit): Kt = 1.69 at r/d = 0.1, D/d = 1.2", () => {
    expect(value("steppedBarTensionPeak", fillet) / 100).toBeCloseTo(1.69, 2)
  })

  it("take the chart tolerance, whatever the stress check", () => {
    const loaded = loadCase(caseDir(peak))
    if (Result.isFailure(loaded)) throw new Error(loaded.failure)
    if (loaded.success.status !== "supported") throw new Error("not supported")
    expect(loaded.success.checks[0]?.tolerance).toBe(TOLERANCE.chartStress)
  })

  it("cannot judge a displacement", () => {
    const check = {
      id: "x",
      quantity: "q",
      at: [0, 0, 0],
      field: { displacement: [1, 0, 0] },
      reference: { formula: "steppedBarTensionPeak", args: fillet },
    }
    const loaded = loadCase(caseDir({ ...peak, checks: [check] }))
    expect(Result.isFailure(loaded) ? loaded.failure : "").toMatch(/chart/)
  })

  it("a peak check's faces must be a selector", () => {
    const check = { ...peak.checks[0], over: { query: { kind: "nonsense" } } }
    const loaded = loadCase(caseDir({ ...peak, checks: [check] }))
    expect(Result.isFailure(loaded) ? loaded.failure : "").toMatch(/selector/)
  })
})

const reference = (id: string, check: string) => {
  const loaded = loadCase(join(CASES_DIR, id))
  if (Result.isFailure(loaded)) throw new Error(loaded.failure)
  if (loaded.success.status !== "supported") throw new Error(`${id} is not supported`)
  const found = loaded.success.checks.find((c) => c.id === check)
  if (found === undefined) throw new Error(`${id} has no check ${check}`)
  return found.reference.value
}

describe("documented references", () => {
  // Guards the transcription of values printed in other codes' validation manuals: each must agree
  // with the closed form it was derived from (code_aster SSLV04 and SSLV100 print 3 digits).
  const [p, ri, ro, E, nu] = [60, 100, 200, 200000, 0.3]

  it("SSLV04 (plane stress) matches Lamé with open ends", () => {
    for (const [point, r] of [
      ["a", ri],
      ["b", ro],
    ] as const) {
      expect(reference("code-aster-sslv04", `radial-displacement-${point}`)).toBeCloseTo(
        value("lameRadialDisplacement", { p, ri, ro, r, E, nu }),
        6,
      )
      expect(reference("code-aster-sslv04", `hoop-stress-${point}`)).toBeCloseTo(
        value("lameHoopStress", { p, ri, ro, r }),
        6,
      )
    }
  })

  it("SSLV100 (plane strain) matches Lamé with zero axial strain", () => {
    const planeStrain = (r: number) =>
      ((p * ri ** 2) / (E * (ro ** 2 - ri ** 2))) * (1 + nu) * ((1 - 2 * nu) * r + ro ** 2 / r)
    expect(reference("code-aster-sslv100", "radial-displacement-a")).toBeCloseTo(planeStrain(ri), 6)
    expect(reference("code-aster-sslv100", "radial-displacement-b")).toBeCloseTo(planeStrain(ro), 6)
  })
})
