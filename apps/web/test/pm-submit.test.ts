import { describe, expect, it } from "vitest"
import { settle } from "../src/components/inspector/PropertiesPanel"

// A refused OK (BadRequest with a fix) only raised a toast in the corner; the PropertiesPanel
// stayed open with no word on why. The refusal now stays in the PropertiesPanel.
describe("settle", () => {
  it("closes the PropertiesPanel when the session accepts the command", () => {
    expect(settle({ ok: true, value: null, events: [] })).toEqual({ close: true })
  })

  it("keeps it open with the refusal and its fix", () => {
    const error = {
      code: "BadRequest",
      retry: "never",
      message: "Fixed Hinge needs cylindrical faces.",
      fix: "Pick a hole such as hole1.",
    } as const
    expect(settle({ ok: false, error })).toEqual({ close: false, refusal: error })
  })

  it("does nothing when there was nothing to send", () => {
    expect(settle(null)).toEqual({ close: false, refusal: null })
  })
})
