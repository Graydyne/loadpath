import { describe, expect, it } from "vitest"
import { blocksUnload, restoreQuestion } from "../src/components/unsaved/unsaved-model"

describe("unsaved changes in the browser", () => {
  const saved = { revision: 4, savedRevision: 4 }
  const edited = { revision: 5, savedRevision: 4 }

  it("asks before the tab closes only when there are unsaved changes", () => {
    expect(blocksUnload(edited, false)).toBe(true)
    expect(blocksUnload(saved, false)).toBe(false)
    expect(blocksUnload(null, false)).toBe(false)
  })

  it("leaves the question to the desktop app, which asks Save, Don't Save or Cancel", () => {
    expect(blocksUnload(edited, true)).toBe(false)
  })

  it("offers to restore with the time the changes were kept, in the person's clock", () => {
    const us = { locale: "en-US", timeZone: "America/New_York" }
    const now = new Date("2026-12-04T02:30:00Z")
    expect(restoreQuestion("2026-12-04T02:11:00Z", now, us)).toBe(
      "Restore unsaved changes from 9:11 PM?",
    )
    expect(restoreQuestion("2026-12-03T02:11:00Z", now, us)).toBe(
      "Restore unsaved changes from yesterday at 9:11 PM?",
    )
  })
})
