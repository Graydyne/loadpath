import { describe, expect, it } from "vitest"
import { notForPerson } from "../../../packages/contracts/test/person-text"
import { errorForPerson } from "../src/lib/person-error"
import { problemText } from "../src/lib/problems"

const shown = (message: string, fix: string) => {
  const error = errorForPerson({ code: "CheckFailed", retry: "never", message, fix })
  expect(notForPerson(`${error.message} ${error.fix}`)).toEqual([])
  return [error.message, error.fix]
}

describe("a refusal shown to a person", () => {
  it("keeps the reason and drops the agent's next command", () => {
    expect(
      shown("No load yet, so there is nothing to analyse.", "Add one with load.add, e.g. {}."),
    ).toEqual(["No load yet, so there is nothing to analyse.", ""])
  })

  it("keeps the part of a fix a person can act on", () => {
    expect(
      shown(
        "The study would not mesh.",
        'Use a smaller size on it with mesh.refine, e.g. "2 mm". Or simplify the part in CAD.',
      ),
    ).toEqual(["The study would not mesh.", "Or simplify the part in CAD."])
  })

  it("is never left without a reason", () => {
    expect(shown("study.apply takes setup commands only.", "")).toEqual([
      "That could not be done.",
      "",
    ])
  })
})

describe("a problem shown to a person", () => {
  it("names no command, even in the study's own words", () => {
    const text = problemText(
      {
        code: "NoHeatPath",
        severity: "error",
        message: "Heat has no way out. Add one with thermal.add.",
        fix: "Add one with thermal.add.",
      },
      { items: [] },
    )
    expect(text).toBe("Heat has no way out.")
  })
})
