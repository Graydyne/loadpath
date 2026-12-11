import { InterfaceIdSchema, ItemIdSchema } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import {
  type ConnectionView,
  confirmAll,
  connectionChoices,
  connectionDescription,
  connectionLabel,
} from "../src/lib/connections"

/*
 * The Connections folder's words and choices (assemblies spec 02): every choice is the setup
 * command an agent would send, so a person and an agent change a pair the same way.
 */

const view = (over: Partial<ConnectionView> = {}): ConnectionView => ({
  interface: InterfaceIdSchema.make("i1"),
  between: ["the gusset", "the flange"],
  handles: ["body2", "body1"],
  shape: "parallelGap",
  status: "unconfirmed",
  kind: null,
  proposal: { cmd: "contact.set", kind: "bonded", between: ["body2", "body1"] },
  fits: ["bonded", "free"],
  reason: "The gusset and the flange are 0.1 mm apart over 800 mm²: bond them across the gap?",
  distance: 0.1,
  item: null,
  friction: null,
  faces: [["f1"], ["f2"]],
  ...over,
})

describe("a connection in the tree", () => {
  it("says what is proposed, or what solves, before the two parts", () => {
    expect(connectionLabel(view())).toBe("Proposed bond: Gusset and the flange")
    expect(connectionLabel(view({ status: "default", kind: "bonded", proposal: null }))).toBe(
      "Bonded: Gusset and the flange",
    )
    expect(connectionLabel(view({ shape: "overlap", proposal: null }))).toBe(
      "Overlap: Gusset and the flange",
    )
  })

  it("offers Confirm, then each other kind that fits, then a reset once someone set it", () => {
    expect(connectionChoices(view()).map((c) => [c.label, c.command])).toEqual([
      ["Confirm", { cmd: "contact.set", kind: "bonded", between: ["body2", "body1"] }],
      ["Leave free", { cmd: "contact.set", kind: "free", between: ["body2", "body1"] }],
    ])
    const set = view({
      status: "set",
      kind: "bonded",
      proposal: null,
      item: ItemIdSchema.make("contact-1"),
    })
    expect(connectionChoices(set).map((c) => [c.label, c.command])).toEqual([
      ["Leave free", { cmd: "contact.set", kind: "free", between: ["body2", "body1"] }],
      ["Reset to default", { cmd: "item.remove", id: "contact-1" }],
    ])
  })

  it("confirms every proposal at once as one change", () => {
    const touching = view({
      interface: InterfaceIdSchema.make("i2"),
      status: "default",
      kind: "bonded",
      proposal: null,
    })
    expect(confirmAll([view(), touching])).toEqual({
      cmd: "study.apply",
      commands: [{ cmd: "contact.set", kind: "bonded", between: ["body2", "body1"] }],
    })
    expect(confirmAll([touching])).toBeNull()
  })
})

describe("a connection in the Contact panel", () => {
  it("says how far apart a bonded pair is and that the faces are tied across it", () => {
    const bonded = view({ status: "set", kind: "bonded", proposal: null })
    expect(connectionDescription(bonded)).toBe("0.1 mm apart; the faces are tied across it.")
  })

  it("keeps the reason for a pair still to confirm, and for a pair that touches", () => {
    expect(connectionDescription(view())).toBe(view().reason)
    const touching = view({ status: "default", kind: "bonded", distance: 0, reason: "They touch." })
    expect(connectionDescription(touching)).toBe("They touch.")
  })
})
