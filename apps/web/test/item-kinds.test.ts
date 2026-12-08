import { describe, expect, it } from "vitest"
import { AVAILABLE_LOAD_KINDS, AVAILABLE_SUPPORT_KINDS } from "@loadpath/contracts"
import { LOAD_TITLE, SUPPORT_TITLE } from "@loadpath/study"
import { LOAD_UI, SUPPORT_UI } from "../src/lib/item-kinds"
import { parseField } from "../src/lib/quantity"

// The type of SUPPORT_UI and LOAD_UI already demands an entry per contract kind; this checks the
// entries are filled in and agree with study's titles, which the report also prints.
describe("item kind UI", () => {
  it("has a title and tooltip for every fixture kind, in study's words", () => {
    for (const k of AVAILABLE_SUPPORT_KINDS) {
      const ui = SUPPORT_UI[k]
      expect(ui.title).toBe(SUPPORT_TITLE[k])
      expect(ui.tooltip).not.toBe("")
    }
  })

  it("has a title, tooltip and a valid default for every load kind", () => {
    for (const k of AVAILABLE_LOAD_KINDS) {
      const ui = LOAD_UI[k]
      expect(ui.title).toBe(LOAD_TITLE[k])
      expect(ui.tooltip).not.toBe("")
      expect(parseField(ui.defaultValue, ui.quantity).ok, `${k} default`).toBe(true)
    }
  })
})
