import { loadpathError } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { formatError } from "../src/index.ts"

describe("formatError", () => {
  it("lists the problems an error carries, each with its fix", () => {
    const text = formatError(
      loadpathError("CheckFailed", "The study has 1 error.", "Fix it.", {
        problems: [
          { code: "NoSupports", severity: "error", message: "No supports.", fix: "Add a fixture." },
        ],
      }),
    )
    expect(text).toContain("1 error to fix before running")
    expect(text).toContain("No supports.")
  })

  it("says the message and fix when the details aren't problems", () => {
    const text = formatError(
      loadpathError("CheckFailed", "The study is not ready.", "Add a fixture.", {
        problems: [{ unexpected: true }],
      }),
    )
    expect(text).toBe("CheckFailed: The study is not ready.\nFix: Add a fixture.\nRetry: after-fix")
  })
})
