import { describe, expect, it } from "vitest"
import { absolutePaths } from "./person-text"

describe("finding absolute paths in text a person reads", () => {
  it("finds macOS, Linux and Windows paths", () => {
    expect(
      absolutePaths(
        'Saved in /private/tmp/claude-501/x/studies. Read "/Users/maya/Work/a.json" and C:\\Work\\b.step.',
      ),
    ).toEqual(["/private/tmp/claude-501/x/studies", "/Users/maya/Work/a.json", "C:\\Work\\b.step"])
  })

  it("leaves units, URLs, fractions and file names alone", () => {
    expect(
      absolutePaths(
        "E in N/mm^2, density 2.7 g/cm^3, see https://loadpath.dev/docs/a, 1/2 of it, in loadpath.standards.json and/or bracket.loadpath.json.",
      ),
    ).toEqual([])
  })
})
