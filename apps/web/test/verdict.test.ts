import { describe, expect, it } from "vitest"
import type { ResultSummary } from "@loadpath/contracts"
import { verdictView } from "../src/lib/verdict"

// The verdict card and the report read this model. The bar: each fact once, numbers grouped and
// rounded, no prose re-printed from the server.

const at = [0, 0, 0] as const

function summary(over: Partial<ResultSummary> = {}): ResultSummary {
  return {
    status: "warning",
    verdict: {
      outcome: "holds",
      headline: "Holds: safety factor 5.41 against a target of 2.",
      detail: "Weakest at the inside face of hole3. More text that should not show.",
      pass: true,
      notes: ["Deflection 0.118765 mm is within the 0.5 mm limit."],
    },
    quality: {
      badge: "amber",
      checks: [
        { id: "equilibrium", status: "pass", message: "Residual 0.0001%", value: 0.0001 },
        { id: "mesh", status: "pass", message: "26001 elements, all good", value: 0 },
        {
          id: "singularity",
          status: "warn",
          message: "One spot grew 17.54527950635527%",
          value: 17.54527950635527,
        },
        {
          id: "convergence",
          status: "warn",
          message: "Peak grew 3.2% under refinement",
          value: 3.2,
        },
        { id: "rigidBody", status: "pass", message: "All rigid-body motion is restrained." },
      ],
    },
    peaks: {
      vonMises: {
        value: 51.0312,
        unit: "MPa",
        at,
        region: "hole3",
        trusted: true,
        min: { value: 0.01, at, region: "" },
      },
      displacement: {
        value: 0.118765,
        unit: "mm",
        at,
        region: "tab",
        min: { value: 0, at, region: "" },
      },
      safetyFactor: { min: 5.4123, target: 2, at },
    },
    reactions: [],
    appliedTotal: [0, 0, -500],
    mesh: { nodes: 40000, elements: 26001, size: 1.95 },
    singularities: [
      {
        at,
        region: "edge of hole1",
        growthPct: 17.54527950635527,
        why: "Sharp edge.",
        advice: "Add a 2 mm fillet.",
      },
    ],
    units: { length: "mm", force: "N", stress: "MPa" },
    ...over,
  }
}

const criteria = { maxDisplacement: { value: 0.5, text: "0.5 mm" } }

const verdict = (
  outcome: ResultSummary["verdict"]["outcome"],
  headline: string,
): ResultSummary["verdict"] => ({
  outcome,
  headline,
  detail: "",
  pass: outcome === "holds" ? true : outcome === "fails" || outcome === "yields" ? false : null,
  notes: [],
})
const view = (
  over: Partial<ResultSummary>,
  limit: { value: number; text: string } | null = criteria.maxDisplacement,
) => verdictView(summary(over), { maxDisplacement: limit }, 275)

describe("verdictView", () => {
  const v = verdictView(summary(), criteria, 275)

  it("says the verdict in one line and the place in another, quality as a word", () => {
    expect(v.headline).toEqual({
      word: "Holds",
      rest: ": safety factor 5.41 against a target of 2.",
      failed: false,
    })
    expect(`${v.place} ${v.quality}.`).toBe(
      "Weakest at the inside face of hole3. Trusted with caveats.",
    )
  })

  it("puts the key numbers the headline does not name in one plain row", () => {
    // "Holds" names both criteria, so the row adds only the stress.
    expect(v.figures).toEqual(["von Mises 51.03 MPa of 275 yield"])
  })

  it("writes each check as a short line with grouped, rounded numbers", () => {
    expect(v.checks.map((c) => c.line)).toEqual([
      "Reactions balance the loads",
      "Elements well shaped",
      "1 sharp edge left out",
      "Peak is approximate: moved 3% on refinement",
      "The supports hold the part",
    ])
    for (const c of v.checks) expect(c.line.length).toBeLessThan(50)
  })

  it("shows the server's sentence only for a non-pass whose short line does not say it", () => {
    // The convergence line already gives its number ("Peak moved 3% on refinement"); the
    // server's sentence would say it twice.
    expect(v.checks.find((c) => c.id === "convergence")?.detail).toBeNull()
    const warned = verdictView(
      summary({
        quality: {
          badge: "amber",
          checks: [
            {
              id: "solver",
              status: "warn",
              message: "CalculiX warned that 3 elements are badly shaped.",
            },
          ],
        },
      }),
      criteria,
      275,
    )
    expect(warned.checks[0]?.detail).toBe("CalculiX warned that 3 elements are badly shaped.")
    expect(v.checks.find((c) => c.id === "singularity")?.detail).toBeNull()
    expect(v.checks.find((c) => c.id === "mesh")?.detail).toBeNull()
  })

  it("lists singular spots with a signed, rounded growth and their why", () => {
    expect(v.singular).toMatchObject([
      { place: "Edge of hole1", growth: "+18%", why: "Sharp edge.", advice: "Add a 2 mm fillet." },
    ])
  })

  it("tidies raw numbers in notes and the mesh line", () => {
    expect(v.notes).toEqual(["Deflection 0.1188 mm is within the 0.5 mm limit."])
    expect(v.mesh).toBe("26,001 elements · 1.95 mm")
  })

  it("marks a fail and drops context it does not have", () => {
    const bad = verdictView(
      summary({
        peaks: {
          ...summary().peaks,
          safetyFactor: { min: 1.4381, target: 2, at },
          vonMises: { ...summary().peaks.vonMises, trusted: false },
        },
        verdict: {
          outcome: "fails",
          headline: "Fails: safety factor 1.44 against a target of 2.",
          detail: "",
          pass: false,
          notes: [],
        },
      }),
      { maxDisplacement: null },
      null,
    )
    expect(bad.headline).toEqual({
      word: "Fails",
      rest: ": safety factor 1.44 against a target of 2.",
      failed: true,
    })
    // An unconverged peak stays a plain number; the convergence check says why it is approximate.
    expect(bad.figures).toEqual(["von Mises 51.03 MPa", "displacement 0.119 mm"])
    expect(bad.checks.find((c) => c.id === "convergence")?.line).toBe(
      "Peak is approximate: moved 3% on refinement",
    )
  })

  describe("headline", () => {
    it("prints the server's headline verbatim, naming every failing criterion", () => {
      const both =
        "Fails: displacement 4.94 mm against a 3 mm limit, and safety factor 1.36 against a target of 2."
      const w = view({ verdict: verdict("fails", both) })
      expect(`${w.headline.word ?? ""}${w.headline.rest}`).toBe(both)
      expect(w.headline).toMatchObject({ word: "Fails", failed: true })
    })

    it("takes the word and its colour from the outcome, never from the text", () => {
      // Yields is a failure too, with its own word: never "Below target".
      expect(
        view({ verdict: verdict("yields", "Yields: safety factor 0.80, below 1.") }).headline,
      ).toEqual({ word: "Yields", rest: ": safety factor 0.80, below 1.", failed: true })
      // An outcome without a word leaves the sentence plain, even if it starts like one.
      const plain = "No pass/fail criteria set: minimum safety factor 5.41."
      expect(view({ verdict: verdict("unchecked", plain) }).headline).toEqual({
        word: null,
        rest: plain,
        failed: false,
      })
      expect(view({ verdict: verdict("refused", "Fails to mesh.") }).headline).toEqual({
        word: null,
        rest: "Fails to mesh.",
        failed: false,
      })
    })

    it("does not repeat in the figures a number the headline already names", () => {
      const disp = { ...summary().peaks.displacement, value: 4.94 }
      // Displacement fails and is named; the passing safety factor is not, so it joins the row.
      const disp4 = view({
        verdict: verdict("fails", "Fails: displacement 4.94 mm against a 0.5 mm limit."),
        peaks: { ...summary().peaks, displacement: disp },
      })
      expect(disp4.figures).toEqual(["safety factor 5.41", "von Mises 51.03 MPa of 275 yield"])
      // Safety factor fails and is named; the passing displacement is not.
      const sf = view({
        verdict: verdict("fails", "Fails: safety factor 1.44 against a target of 2."),
        peaks: { ...summary().peaks, safetyFactor: { min: 1.44, target: 2, at } },
      })
      expect(sf.figures).toEqual([
        "von Mises 51.03 MPa of 275 yield",
        "displacement 0.119 mm of 0.5 mm",
      ])
      // No target: a displacement-only "Holds" leaves the safety factor for the row.
      const noTarget = view({
        verdict: verdict("holds", "Holds: displacement 0.119 mm within a 0.5 mm limit."),
        peaks: { ...summary().peaks, safetyFactor: { min: 5.41, target: null, at } },
      })
      expect(noTarget.figures).toEqual(["safety factor 5.41", "von Mises 51.03 MPa of 275 yield"])
    })
  })

  it("carries the server's suggested fixes, never for a passing check", () => {
    const fine = { cmd: "mesh.set", size: "fine" } as const
    const target = { cmd: "study.set", targetSafetyFactor: 2 } as const
    const refine = { cmd: "mesh.refine", target: "f12", size: "0.5 mm" } as const
    const base = summary()
    const w = verdictView(
      summary({
        verdict: { ...base.verdict, fix: target },
        quality: {
          badge: "amber",
          checks: [
            { id: "convergence", status: "warn", message: "Moved.", value: 6, fix: fine },
            { id: "mesh", status: "pass", message: "Fine.", value: 0, fix: fine },
          ],
        },
        singularities: base.singularities.map((x) => ({ ...x, fix: refine })),
      }),
      criteria,
      275,
    )
    expect(w.fix).toEqual(target)
    expect(w.checks.map((c) => c.fix)).toEqual([fine, null])
    expect(w.singular[0]?.fix).toEqual(refine)
  })
})
