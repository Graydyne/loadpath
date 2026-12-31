import {
  FaceIdSchema,
  type ResultSummary,
  type RunInfo,
  VersionSchema,
  staticSummaryOf,
} from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { formatSummary } from "../src/index.ts"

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

const pass = (id: "rigidBody" | "equilibrium" | "mesh" | "singularity" | "convergence") => ({
  id,
  status: "pass" as const,
  message: `${id} fine.`,
})

const summary = (solver: ResultSummary["quality"]["checks"][number]): ResultSummary => ({
  analysis: "static",
  status: solver.status === "pass" ? "ok" : "warning",
  verdict: {
    outcome: "holds",
    headline: "Holds: safety factor 2.30 against a target of 2.",
    detail: "",
    pass: true,
    motion: { kind: "small", share: 0.001 },
    missed: [],
    notes: [],
  },
  quality: {
    badge: solver.status === "pass" ? "green" : "amber",
    checks: [
      pass("rigidBody"),
      pass("equilibrium"),
      pass("mesh"),
      pass("singularity"),
      pass("convergence"),
      solver,
    ],
  },
  peaks: {
    governing: { at: [1, 2, 3], region: "Inside corner", faces: [FaceIdSchema.make("f1")] },
    vonMises: {
      value: 120,
      unit: "MPa",
      trusted: true,
      min: null,
    },
    displacement: { value: 0.1, unit: "mm", at: [1, 2, 3], region: "Tip", min: null },
    safetyFactor: { min: 2.3, target: 2, belowTarget: 0 },
  },
  reactions: [],
  appliedTotal: [0, 0, -500],
  mesh: { nodes: 10, elements: 1, size: 2 },
  run: TEST_RUN,
  singularities: [],
  limits: { yield: 276, maxDisplacement: null },
  units: { length: "mm", force: "N", stress: "MPa" },
})

describe("results_summary text", () => {
  it("says trusted with caveats, and names the CalculiX warning, when the solver warned", () => {
    const message = "Trusted with caveats: CalculiX warned that applied moment is not used."
    const text = formatSummary(summary({ id: "solver", status: "warn", message }))
    expect(text).toContain(message)
    const peak = text.split("\n").find((l) => l.includes("von Mises")) ?? ""
    expect(peak).toContain("TRUSTED WITH CAVEATS")
  })

  it("prints each suggested fix as a command, only here", () => {
    const base = summary({
      id: "solver",
      status: "pass",
      message: "CalculiX finished without warnings.",
    })
    const text = formatSummary({
      ...base,
      verdict: { ...base.verdict, fix: { cmd: "study.set", targetSafetyFactor: 2 } },
      quality: {
        ...base.quality,
        checks: base.quality.checks.map((c) =>
          c.id === "convergence"
            ? { ...c, status: "warn" as const, fix: { cmd: "mesh.set", size: "fine" } }
            : c,
        ),
      },
    })
    const lines = text.split("\n")
    const at = lines.findIndex((l) => l.includes("convergence"))
    expect(lines[at + 1]?.trim()).toBe('Fix: {"cmd":"mesh.set","size":"fine"}')
    expect(text).toContain('\nFix: {"cmd":"study.set","targetSafetyFactor":2}')
  })

  it("names the toolchain behind the numbers", () => {
    const text = formatSummary(summary({ id: "solver", status: "pass", message: "Clean." }))
    expect(text).toContain(
      "Toolchain: Loadpath 0.0.0, CalculiX 2.24, linear solver PaStiX, Gmsh 4.15.2, OpenCASCADE 8.0.2, element type C3D10, mesh size 2 mm.",
    )
  })

  it("says what changed since the last run on another toolchain", () => {
    const base = summary({ id: "solver", status: "pass", message: "Clean." })
    const text = formatSummary({
      ...base,
      run: {
        ...TEST_RUN,
        change: {
          previous: { ...TEST_RUN.toolchain, linearSolver: "spooles" },
          trustedPeak: 100,
          sameSetup: true,
        },
      },
    })
    expect(text).toMatch(
      /\nSince the last run the toolchain changed \(linear solver SPOOLES → PaStiX\); the trusted peak moved from 100 MPa to /,
    )
  })

  it("says what qualifies the verdict right under it, with its fix, before the checks", () => {
    const base = summary({ id: "solver", status: "pass", message: "Clean." })
    const text = formatSummary({
      ...base,
      verdict: {
        ...base.verdict,
        notes: ["The load runs straight into the support."],
        fix: { cmd: "study.set", targetSafetyFactor: 2 },
      },
    })
    const lines = text.split("\n")
    expect(lines[0]).toContain("Holds: safety factor 2.30")
    expect(lines[1]).toBe("Note: The load runs straight into the support.")
    expect(lines[2]).toContain("study.set")
    expect(lines[3]).toBe("Quality checks:")
    expect(text.split("Note: ")).toHaveLength(2)
  })

  it("prints a clean run's peak without a caveat", () => {
    const text = formatSummary(
      summary({ id: "solver", status: "pass", message: "CalculiX finished without warnings." }),
    )
    expect(text).not.toContain("CAVEATS")
  })
})

describe("a nonlinear run's summary text (PRD H10)", () => {
  const any = summary({ id: "solver", status: "pass", message: "Clean." })
  const base = staticSummaryOf(any)
  if (base === null) throw new Error("the fixture is a static summary")
  const fillet = { at: [1, 2, 3] as const, region: "the fillet" }

  it("states the plastic strain against its limit and what unloading left", () => {
    const text = formatSummary({
      ...base,
      nonlinear: {
        plasticity: true,
        largeDeformation: false,
        reached: 1,
        plasticStrain: {
          peak: { value: 0.004, ...fillet },
          trusted: true,
          limit: { from: "steelDefault", value: 0.05, material: "Test steel" },
          curveEnd: 0.1,
          yieldedShare: 0.02,
        },
        unloaded: {
          permanentSet: { value: 0.02, ...fillet },
          residualStress: { value: 140, ...fillet },
        },
        incrementCheck: null,
      },
    })
    expect(text).toContain(
      "Nonlinear: plasticity (isotropic hardening on the material's curve); the whole load was applied.",
    )
    expect(text).toContain(
      "plastic strain 0.4% max at the fillet (1, 2, 3) (the 5% default limit, taken from steel)",
    )
    expect(text).toContain("permanent set  0.02 mm at the fillet after unloading")
    expect(text).toContain("residual stress 140 MPa von Mises at the fillet")
  })

  it("says how far a refused run's load got, and flags a linear run that turned far", () => {
    const refused = formatSummary({
      ...base,
      status: "refused",
      nonlinear: {
        plasticity: true,
        largeDeformation: false,
        reached: 0.91,
        plasticStrain: null,
        unloaded: null,
        incrementCheck: null,
      },
    })
    expect(refused).toContain("stopped at 91% of the load")
    const turned = formatSummary({ ...base, largeRotation: { value: 0.3, ...fillet } })
    expect(turned).toContain("Rotation: 17° at the fillet")
  })
})
