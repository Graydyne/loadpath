import { describe, expect, it } from "vitest"
import { buildReport } from "../src"
import { input, summary } from "./fixture"

/*
 * A nonlinear run's report (PRD H10): it says it is nonlinear, states what it assumes in place of
 * the linear limits (isotropic hardening, monotonic loading, no rate effects, no damage or
 * fracture), and lists the plastic strain, its limit and what unloading left.
 */

const text = (html: string) =>
  html
    .replace(/<style>[\s\S]*?<\/style>/, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")

const fillet = { at: [1, 2, 3] as const, region: "the fillet" }

describe("a nonlinear run's report", () => {
  const html = text(
    buildReport(
      input({
        summary: {
          ...summary,
          nonlinear: {
            plasticity: true,
            largeDeformation: true,
            reached: 1,
            plasticStrain: {
              peak: { value: 0.004, ...fillet },
              trusted: true,
              limit: { value: 0.05, set: false },
              curveEnd: 0.1,
              yieldedShare: 0.02,
            },
            unloaded: {
              permanentSet: { value: 0.02, ...fillet },
              residualStress: { value: 140, ...fillet },
            },
            incrementCheck: null,
          },
        },
      }),
    ),
  )

  it("names the analysis and its assumptions, not the linear ones it lifts", () => {
    expect(html).toContain("Nonlinear static analysis")
    for (const words of [
      "isotropic hardening",
      "Monotonic loading",
      "No rate or temperature effects",
      "No damage or fracture",
      "Large deformation",
    ])
      expect(html).toContain(words)
    expect(html).not.toContain("Small displacements: stiffness and loads stay")
    expect(html).not.toContain("Linear elastic, isotropic material")
  })

  it("lists the plastic strain against its limit, the permanent set and the residual stress", () => {
    expect(html).toContain("Maximum plastic strain 0.4% the fillet")
    expect(html).toContain("Plastic strain limit 5% (default)")
    expect(html).toContain("Permanent set after unloading 0.02 mm the fillet")
    expect(html).toContain("Residual von Mises stress 140 MPa the fillet")
  })

  it("keeps a linear run's report as it was", () => {
    const linear = text(buildReport(input()))
    expect(linear).toContain("Linear static analysis")
    expect(linear).not.toContain("Monotonic loading")
  })
})
