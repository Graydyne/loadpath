import { FaceIdSchema, type ResultSummary, type RunInfo, VersionSchema } from "@loadpath/contracts"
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

  it("prints a clean run's peak without a caveat", () => {
    const text = formatSummary(
      summary({ id: "solver", status: "pass", message: "CalculiX finished without warnings." }),
    )
    expect(text).not.toContain("CAVEATS")
  })
})
