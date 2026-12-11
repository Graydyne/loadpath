import { Result } from "effect"
import { describe, expect, it } from "vitest"
import { checkStudy, describeEntry, parseStudy, serializeStudy } from "../src"
import { apply, applyAll, bracketStudy, expectFailure, tryApply } from "./helpers"

/* Nonlinear static (PRD H10): plasticity, large deformation and unloading on a static study. */

const steelWithCurve = {
  cmd: "material.assign",
  custom: {
    name: "Steel S355 (mill certificate)",
    E: "210 GPa",
    nu: 0.3,
    density: "7.85 g/cm^3",
    yield: "355 MPa",
    plastic: {
      points: [
        { stress: "355 MPa", strain: 0 },
        { stress: "470 MPa", strain: 0.1 },
      ],
      source: "Mill certificate 4711, tensile test, true stress-strain",
    },
  },
} as const

describe("study.set nonlinear options", () => {
  it("turns plasticity, large deformation and unloading on, and says so in history", () => {
    const study = apply(bracketStudy(), {
      cmd: "study.set",
      analysis: { type: "static", plasticity: true, largeDeformation: true, unload: true },
      maxPlasticStrain: 0.02,
    }).study
    expect(study.analysis).toMatchObject({
      type: "static",
      nonlinear: { plasticity: true, largeDeformation: true, unload: true },
      criteria: { maxPlasticStrain: 0.02 },
    })
    const last = study.history.at(-1)
    expect(last && describeEntry(last)).toContain("plasticity")
  })

  it("keeps the switches not named, and leaves a linear study without them", () => {
    const plastic = apply(bracketStudy(), {
      cmd: "study.set",
      analysis: { type: "static", plasticity: true, unload: true },
    }).study
    const both = apply(plastic, {
      cmd: "study.set",
      analysis: { type: "static", largeDeformation: true },
    }).study
    expect(both.analysis).toMatchObject({
      nonlinear: { plasticity: true, largeDeformation: true, unload: true },
    })
    // Plasticity off takes unloading with it; both off is a linear study again.
    const off = apply(both, {
      cmd: "study.set",
      analysis: { type: "static", plasticity: false, largeDeformation: false },
    }).study
    expect(off.analysis).not.toHaveProperty("nonlinear")
  })

  it("refuses unloading without plasticity, saying how to ask for both", () => {
    const e = expectFailure(
      tryApply(bracketStudy(), { cmd: "study.set", analysis: { type: "static", unload: true } }),
    )
    expect(e._tag).toBe("InvalidCommand")
    expect(e.fix).toContain('"plasticity":true')
  })

  it("refuses a plastic strain limit on a frequency study", () => {
    const modal = apply(bracketStudy(), { cmd: "study.set", analysis: { type: "modal" } }).study
    const e = expectFailure(tryApply(modal, { cmd: "study.set", maxPlasticStrain: 0.05 }))
    expect(e._tag).toBe("InvalidCommand")
  })

  it("runs plasticity on a library metal with a MIL-HDBK-5J curve, no curve asked for", () => {
    const plastic = apply(bracketStudy(), {
      cmd: "study.set",
      analysis: { type: "static", plasticity: true },
    }).study
    expect(checkStudy(plastic).map((p) => p.code)).not.toContain("PlasticCurveMissing")
  })

  it("refuses plasticity on a material without a curve, and never invents one", () => {
    // MIL-HDBK-5J draws no curve for AISI 1018: the library gives it none.
    const noCurve = apply(bracketStudy(), { cmd: "material.assign", material: "steel-1018" }).study
    const plastic = apply(noCurve, {
      cmd: "study.set",
      analysis: { type: "static", plasticity: true },
    }).study
    const missing = checkStudy(plastic).find((p) => p.code === "PlasticCurveMissing")
    expect(missing?.severity).toBe("error")
    expect(missing?.message).toContain("Steel AISI 1018")
    expect(missing?.command).toEqual({
      cmd: "study.set",
      analysis: { type: "static", plasticity: false },
    })
    const cited = apply(plastic, steelWithCurve).study
    expect(checkStudy(cited).map((p) => p.code)).not.toContain("PlasticCurveMissing")
    // Large deformation alone needs no curve: the material stays elastic.
    const flexure = apply(bracketStudy(), {
      cmd: "study.set",
      analysis: { type: "static", largeDeformation: true },
    }).study
    expect(checkStudy(flexure).map((p) => p.code)).not.toContain("PlasticCurveMissing")
  })

  it("refuses a curve without a source, or one that softens", () => {
    const { source: _, ...unsourced } = steelWithCurve.custom.plastic
    expect(
      expectFailure(
        tryApply(bracketStudy(), {
          ...steelWithCurve,
          custom: { ...steelWithCurve.custom, plastic: unsourced },
        }),
      )._tag,
    ).toBe("InvalidCommand")
    const softening = {
      ...steelWithCurve.custom.plastic,
      points: [
        { stress: "355 MPa", strain: 0 },
        { stress: "300 MPa", strain: 0.1 },
      ],
    }
    const e = expectFailure(
      tryApply(bracketStudy(), {
        ...steelWithCurve,
        custom: { ...steelWithCurve.custom, plastic: softening },
      }),
    )
    expect(e.message).toContain("softening")
  })

  it("saves and reopens the options and the curve; a linear study's file has neither", () => {
    const linear = serializeStudy(bracketStudy())
    expect(linear).not.toContain("nonlinear")
    expect(linear).not.toContain("maxPlasticStrain")
    const plastic = applyAll(bracketStudy(), [
      steelWithCurve,
      { cmd: "study.set", analysis: { type: "static", plasticity: true, unload: true } },
    ])
    const text = serializeStudy(plastic)
    const reopened = Result.getOrThrow(parseStudy(text))
    expect(reopened.analysis).toEqual(plastic.analysis)
    expect(reopened.materials.default?.properties.plastic?.points).toEqual([
      { stress: 355, strain: 0 },
      { stress: 470, strain: 0.1 },
    ])
  })
})
