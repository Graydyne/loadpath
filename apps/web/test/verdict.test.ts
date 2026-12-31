import { describe, expect, it } from "vitest"
import { type FaceId, type StaticSummary, type RunInfo, VersionSchema } from "@loadpath/contracts"
import { bucklingFixture } from "../src/gallery/fixtures"
import { verdictView } from "../src/lib/verdict"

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

// The verdict card and the report read this model. The bar: each fact once, numbers grouped and
// rounded, no prose re-printed from the server.

const at = [0, 0, 0] as const

function summary(over: Partial<StaticSummary> = {}): StaticSummary {
  return {
    analysis: "static",
    status: "warning",
    verdict: {
      outcome: "holds",
      headline: "Holds: safety factor 4.44 against a target of 2.",
      detail: "Weakest at the bore of the right hole in the base. More text that should not show.",
      pass: true,
      motion: { kind: "small", share: 0.001 },
      missed: [],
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
      governing: { at, region: "hole3", faces: ["f1" as FaceId] },
      vonMises: {
        value: 54.3081,
        unit: "MPa",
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
      safetyFactor: { min: 4.4434, target: 2, belowTarget: 0 },
    },
    reactions: [],
    appliedTotal: [0, 0, -500],
    mesh: { nodes: 40000, elements: 26001, size: 1.95 },
    run: TEST_RUN,
    singularities: [
      {
        at,
        region: "edge of hole1",
        growthPct: 17.54527950635527,
        stress: { first: 118, refined: 138.7 },
        why: "Sharp edge.",
        advice: "Add a 2 mm fillet.",
      },
    ],
    limits: { yield: 275, maxDisplacement: { value: 0.5, text: "0.5 mm" } },
    units: { length: "mm", force: "N", stress: "MPa" },
    ...over,
  }
}

type Limit = StaticSummary["limits"]["maxDisplacement"]
/** The summary as solved against this displacement limit. */
const withLimit = (s: StaticSummary, maxDisplacement: Limit): StaticSummary => ({
  ...s,
  limits: { ...s.limits, maxDisplacement },
})

const criteria = { maxDisplacement: { value: 0.5, text: "0.5 mm" } } as const

const verdict = (
  outcome: StaticSummary["verdict"]["outcome"],
  headline: string,
): StaticSummary["verdict"] => ({
  outcome,
  headline,
  detail: "",
  pass: outcome === "holds" ? true : outcome === "fails" || outcome === "yields" ? false : null,
  motion: { kind: "small", share: 0.001 },
  missed: [],
  notes: [],
})
const view = (over: Partial<StaticSummary>, limit: Limit = criteria.maxDisplacement) =>
  verdictView(withLimit(summary(over), limit))

describe("verdictView", () => {
  const v = verdictView(summary())

  it("says the verdict in one line and the place in another, quality as a word", () => {
    expect(v.headline).toEqual({
      word: "Holds",
      rest: ": safety factor 4.44 against a target of 2.",
      failed: false,
    })
    expect(`${v.place} ${v.quality}.`).toBe(
      "Weakest at the bore of the right hole in the base. Trusted with caveats.",
    )
  })

  it("gives each judged number once, with its limit, and no stress beside a safety factor", () => {
    expect(v.facts.join(" ")).toBe(
      "Safety factor 4.44, target 2. Displacement 0.119 mm, limit 0.5 mm.",
    )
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
      withLimit(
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
        criteria.maxDisplacement,
      ),
    )
    expect(warned.checks[0]?.detail).toBe("CalculiX warned that 3 elements are badly shaped.")
    expect(v.checks.find((c) => c.id === "singularity")?.detail).toBeNull()
    expect(v.checks.find((c) => c.id === "mesh")?.detail).toBeNull()
  })

  it("lists singular spots with both meshes' stress, a signed growth and their why", () => {
    expect(v.singular).toMatchObject([
      {
        place: "Edge of hole1",
        evidence: "118 → 138.7 MPa when refined, +18%",
        why: "Sharp edge.",
        advice: "Add a 2 mm fillet.",
      },
    ])
  })

  it("tidies raw numbers in notes and the mesh line", () => {
    expect(v.notes).toEqual(["Deflection 0.1188 mm is within the 0.5 mm limit."])
    expect(v.mesh).toBe("26,001 elements · 1.95 mm")
  })

  // Audit #8 (user's screenshot): "Last result: Fails: displacement …" was two colons, a long light
  // sentence, a fragment "von Mises 203 MPa of 276 yield" repeating the safety factor, and the
  // place glued to the trust word. Now: a short title, then one paragraph of numbers and place.
  it("leads with a short title, then the numbers and the place as one paragraph", () => {
    const both = view(
      {
        verdict: verdict(
          "fails",
          "Fails: displacement 4.94 mm against a 3 mm limit, and safety factor 1.36 against a target of 2.",
        ),
        peaks: {
          ...summary().peaks,
          displacement: { ...summary().peaks.displacement, value: 4.94 },
          safetyFactor: { ...summary().peaks.safetyFactor, min: 1.36, target: 2 },
        },
      },
      { value: 3, text: "3 mm" },
    )
    expect(both.title).toEqual({
      word: "Fails",
      rest: " on displacement and safety factor",
      failed: true,
    })
    expect(both.facts.join(" ")).toBe(
      "Displacement 4.94 mm, limit 3 mm. Safety factor 1.36, target 2.",
    )
    const held = view({}, null)
    expect(held.title.word).toBe("Holds")
    expect(held.title.failed).toBe(false)
    expect(held.facts.join(" ")).toBe("Safety factor 4.44, target 2. Displacement 0.119 mm.")
    for (const t of [both.title, held.title]) expect(`${t.word ?? ""}${t.rest}`).not.toMatch(/:/)
  })

  // Audit #8: with no target, the card said so in the headline, again as a note, and once more as
  // the "Set a target" action. The action says what to do; the note is not repeated.
  it("says 'no target' once: the action, not a note restating it", () => {
    const none = verdictView(
      withLimit(
        summary({
          verdict: {
            ...verdict("unchecked", "No pass/fail criteria set: minimum safety factor 4.44."),
            notes: ["Set a target safety factor to get a pass or fail."],
            fix: { cmd: "study.set", targetSafetyFactor: 2 },
          },
        }),
        null,
      ),
    )
    expect(none.fix).not.toBeNull()
    expect(none.notes).toEqual([])
  })

  // Audit #8: "1,204", then "1500 mm", then "1.25e6 yield" in one card.
  it("groups thousands and never writes exponent form, in the headline and the numbers", () => {
    const huge = verdictView(
      withLimit(
        summary({
          verdict: {
            ...verdict("holds", "Holds: displacement 1234.5678 mm against a limit of 1500 mm."),
          },
          peaks: {
            ...summary().peaks,
            vonMises: { ...summary().peaks.vonMises, value: 1038.6 },
            // A yield of about 1,250,000 MPa, solved into the result.
            safetyFactor: { min: 1203.5, target: null, belowTarget: 0 },
          },
        }),
        { value: 1500, text: "1500 mm" },
      ),
    )
    const text = `${huge.headline.rest} ${huge.facts.join(" ")}`
    expect(text).toContain("1,500 mm")
    expect(text).not.toMatch(/\d{4}|\de\d/)
  })

  it("titles a buckling part that moves too far, not as one with no criteria", () => {
    const base = bucklingFixture()
    const far = verdictView({
      ...base,
      verdict: {
        ...base.verdict,
        outcome: "unchecked",
        pass: null,
        motion: { kind: "small", share: 0.12 },
        missed: [],
      },
    })
    expect(far.title.rest).toBe("Moves too far to judge")
  })

  it("marks a fail and drops context it does not have", () => {
    const bad = verdictView(
      withLimit(
        summary({
          peaks: {
            ...summary().peaks,
            safetyFactor: { min: 1.4381, target: 2, belowTarget: 0.02 },
            vonMises: { ...summary().peaks.vonMises, trusted: false },
          },
          verdict: {
            outcome: "fails",
            headline: "Fails: safety factor 1.44 against a target of 2.",
            detail: "",
            pass: false,
            motion: { kind: "small", share: 0.001 },
            missed: ["targetSafetyFactor"],
            notes: [],
          },
        }),
        null,
      ),
    )
    expect(bad.headline).toEqual({
      word: "Fails",
      rest: ": safety factor 1.44 against a target of 2.",
      failed: true,
    })
    // An unconverged peak stays a plain number; the convergence check says why it is approximate.
    expect(bad.facts.join(" ")).toBe("Safety factor 1.44, target 2. Displacement 0.119 mm.")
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
      const plain = "No pass/fail criteria set: minimum safety factor 4.44."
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
  })

  it("carries the server's suggested fixes, never for a passing check", () => {
    const fine = { cmd: "mesh.set", size: "fine" } as const
    const target = { cmd: "study.set", targetSafetyFactor: 2 } as const
    const refine = { cmd: "mesh.refine", target: "f12", size: "0.5 mm" } as const
    const base = summary()
    const w = verdictView(
      withLimit(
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
        criteria.maxDisplacement,
      ),
    )
    expect(w.fix).toEqual(target)
    expect(w.checks.map((c) => c.fix)).toEqual([fine, null])
    expect(w.singular[0]?.fix).toEqual(refine)
  })
})

// During a rerun the study already has the new material, but the card still shows the old
// result: it must quote the yield that result was solved with, never the study's current one.
describe("the yield a verdict quotes", () => {
  it("is the one its result was solved with, carried in the summary", () => {
    const s = summary({
      peaks: {
        ...summary().peaks,
        vonMises: { ...summary().peaks.vonMises, value: 100 },
        safetyFactor: { min: 2.41, target: 2, belowTarget: 0 },
      },
      limits: { yield: 241, maxDisplacement: null },
    })
    const v = verdictView(withLimit(s, null))
    expect(v.figures.join(" ")).toContain("of 241 yield")
  })
  it("is none when the result had no yield strength", () => {
    const s = summary({
      peaks: { ...summary().peaks, safetyFactor: { min: null, target: null, belowTarget: null } },
      limits: { yield: null, maxDisplacement: null },
    })
    expect(verdictView(withLimit(s, null)).figures.join(" ")).not.toContain("yield")
  })
})
