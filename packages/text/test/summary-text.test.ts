import type { FaceId, ResultSummary } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { formatSummary } from "../src/index.ts"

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
    governing: { at: [1, 2, 3], region: "Inside corner", faces: ["f1" as FaceId] },
    vonMises: {
      value: 120,
      unit: "MPa",
      trusted: true,
      min: null,
    },
    displacement: { value: 0.1, unit: "mm", at: [1, 2, 3], region: "Tip", min: null },
    safetyFactor: { min: 2.3, target: 2 },
  },
  reactions: [],
  appliedTotal: [0, 0, -500],
  mesh: { nodes: 10, elements: 1, size: 2 },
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

  it("prints a clean run's peak without a caveat", () => {
    const text = formatSummary(
      summary({ id: "solver", status: "pass", message: "CalculiX finished without warnings." }),
    )
    expect(text).not.toContain("CAVEATS")
  })
})
