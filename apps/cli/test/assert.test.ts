import {
  FaceIdSchema,
  type ResultMetrics,
  type ResultSummary,
  metricsOf,
  sweepRow,
  type RunInfo,
  VersionSchema,
} from "@loadpath/contracts"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { evaluate, parseAssertion } from "../src/assert.ts"

const TEST_RUN: RunInfo = {
  toolchain: {
    loadpath: VersionSchema.make("0.0.0"),
    ccx: VersionSchema.make("2.24"),
    linearSolver: "pastix",
    gmsh: VersionSchema.make("4.15.2"),
    occ: VersionSchema.make("8.0.2"),
    elementType: "C3D10",
    meshSize: 2,
  },
  change: null,
}

const ok = (text: string) => {
  const parsed = parseAssertion(text)
  if (Result.isFailure(parsed)) throw new Error(parsed.failure.error.message)
  return parsed.success
}

const amber: ResultMetrics = {
  status: "warning",
  badge: "amber",
  pass: true,
  minSafetyFactor: 2.5,
  maxDisplacement: 0.4,
  peakVonMises: 110,
  singularities: 0,
}

const at = [0, 0, 0] as const

/** A run whose peak stress did not converge when the mesh was refined: 150 MPa, not trusted. */
const unconverged: ResultSummary = {
  analysis: "static",
  status: "warning",
  verdict: {
    outcome: "holds",
    headline: "Holds: safety factor 1.84 ≥ 1.5.",
    detail: "Weakest at the corner.",
    pass: true,
    motion: { kind: "small", share: 0.001 },
    missed: [],
    notes: [],
  },
  quality: {
    badge: "amber",
    checks: [{ id: "convergence", status: "warn", message: "The peak did not converge." }],
  },
  peaks: {
    governing: { at, region: "the corner", faces: [FaceIdSchema.make("f1")] },
    vonMises: { value: 150, unit: "MPa", trusted: false, min: null },
    displacement: { value: 0.2, unit: "mm", at, region: "the tip", min: null },
    safetyFactor: { min: 1.84, target: 1.5, belowTarget: 0 },
  },
  reactions: [],
  appliedTotal: [0, 0, -500],
  mesh: { nodes: 1000, elements: 500, size: 2 },
  run: TEST_RUN,
  singularities: [],
  limits: { yield: 276, maxDisplacement: null },
  units: { length: "mm", force: "N", stress: "MPa" },
}

describe("--assert", () => {
  it("parses metrics with units into internal units", () => {
    expect(ok("disp<=0.02in")).toMatchObject({ metric: "disp", op: "<=", value: 0.508 })
    expect(ok("vm < 0.2 GPa")).toMatchObject({ metric: "vm", op: "<", value: 200 })
    expect(ok("sf>=2")).toMatchObject({ metric: "sf", value: 2 })
  })

  it("refuses a length without a unit and a stress given as a length", () => {
    expect(Result.isFailure(parseAssertion("disp<=0.5"))).toBe(true)
    expect(Result.isFailure(parseAssertion("vm<5mm"))).toBe(true)
    expect(Result.isFailure(parseAssertion("quality>=green"))).toBe(true)
  })

  it("evaluates against the metrics and reports the measured value with its quality", () => {
    expect(evaluate(ok("sf>=2"), amber)).toEqual({
      assertion: "sf>=2",
      ok: true,
      actual: "2.50 (quality amber)",
    })
    expect(evaluate(ok("disp<=0.3mm"), amber).ok).toBe(false)
    expect(evaluate(ok("quality==green"), amber).ok).toBe(false)
    expect(evaluate(ok("pass"), amber)).toMatchObject({ ok: true, actual: "PASS" })
  })

  it("fails numeric checks on a refused run or an untrusted stress instead of passing silently", () => {
    const refused: ResultMetrics = {
      ...amber,
      status: "refused",
      minSafetyFactor: null,
      peakVonMises: null,
    }
    expect(evaluate(ok("sf>=1"), refused)).toMatchObject({
      ok: false,
      actual: "run refused: no numbers",
    })
    expect(evaluate(ok("vm<1000MPa"), { ...amber, peakVonMises: null })).toMatchObject({
      ok: false,
      actual: "no trusted peak stress",
    })
  })

  // A comparison answers for its own number; `pass` answers for the part.
  it("fails pass, not sf>=X, on a part that moves too far to judge", () => {
    const far = metricsOf({
      ...unconverged,
      verdict: {
        ...unconverged.verdict,
        outcome: "unchecked",
        pass: null,
        motion: { kind: "small", share: 2.79 },
        missed: ["targetSafetyFactor"],
      },
    })
    expect(evaluate(ok("pass"), far)).toMatchObject({ ok: false, actual: "NO PASS/FAIL" })
    expect(evaluate(ok("sf>=1.5"), far)).toMatchObject({ ok: true })
  })

  // `loadpath sweep --assert "vm<…"` passed on an unconverged peak that `loadpath run` refused:
  // the sweep row carried the untrusted value. Both now read metricsOf.
  it("fails vm<X on an unconverged peak, for a run and for a sweep row alike", () => {
    const vm = ok("vm<200MPa")
    expect(evaluate(vm, metricsOf(unconverged))).toMatchObject({
      ok: false,
      actual: "no trusted peak stress",
    })
    const row = sweepRow("500 N", unconverged, { kind: "solved" })
    expect(row.ok && evaluate(vm, row.metrics)).toMatchObject({
      ok: false,
      actual: "no trusted peak stress",
    })
  })
})
