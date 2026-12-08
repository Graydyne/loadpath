import { describe, expect, it } from "vitest"
import { checkStudy, describeEntry } from "../src"
import { apply, bracketStudy, expectFailure, tryApply } from "./helpers"

/* The study type: setting it, the criteria each type takes, and what this build can run. */

describe("study.set analysis", () => {
  it("starts a static study judged by its safety factor and displacement", () => {
    const study = apply(bracketStudy(), {
      cmd: "study.set",
      targetSafetyFactor: 2,
      maxDisplacement: "0.5 mm",
    }).study
    expect(study.analysis).toMatchObject({
      type: "static",
      criteria: { targetSafetyFactor: 2, maxDisplacement: { text: "0.5 mm" } },
    })
  })

  it("switches type with that type's defaults and says which criteria it dropped", () => {
    const set = apply(bracketStudy(), { cmd: "study.set", targetSafetyFactor: 2 }).study
    const modal = apply(set, { cmd: "study.set", analysis: { type: "modal" } }).study
    expect(modal.analysis).toEqual({
      type: "modal",
      modes: 6,
      range: null,
      criteria: { minFrequency: null, avoid: [] },
    })
    const last = modal.history.at(-1)
    expect(last && describeEntry(last)).toContain("dropped the 2 safety factor target")
  })

  it("refuses a criterion the type does not judge by, naming the ones it does", () => {
    const modal = apply(bracketStudy(), { cmd: "study.set", analysis: { type: "modal" } }).study
    const e = expectFailure(tryApply(modal, { cmd: "study.set", targetSafetyFactor: 2 }))
    expect(e._tag).toBe("InvalidCommand")
    expect(e.message).toContain("minFrequency")
  })

  it("lists a type this build cannot solve as the study's first problem", () => {
    const thermal = apply(bracketStudy(), { cmd: "study.set", analysis: { type: "thermal" } }).study
    const [first] = checkStudy(thermal)
    expect(first?.code).toBe("AnalysisNotAvailable")
    expect(first?.severity).toBe("error")
    expect(checkStudy(bracketStudy()).map((p) => p.code)).not.toContain("AnalysisNotAvailable")
  })
})
