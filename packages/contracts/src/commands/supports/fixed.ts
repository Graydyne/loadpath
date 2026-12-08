import { Schema } from "effect"
import { kindEntry } from "../../kinds"
import { OptionalName, supportOrLoadTarget } from "../shared"

export const FixedSupportSchema = Schema.Struct({
  cmd: Schema.Literal("support.add"),
  kind: Schema.Literal("fixed"),
  target: supportOrLoadTarget("The faces to hold."),
  name: OptionalName,
})

export const FIXED_KIND = kindEntry({
  schema: FixedSupportSchema,
  available: true,
  noun: "a fixed support",
  when: "No movement at all: bolted, clamped or welded faces.",
  examples: [
    { cmd: "support.add", kind: "fixed", target: "holes.mount[*]", name: "Bolt holes" },
    {
      cmd: "support.add",
      kind: "fixed",
      target: { query: { kind: "hole", smallest: 2 } },
      name: "Bolt holes",
    },
    {
      cmd: "support.add",
      kind: "fixed",
      target: { patch: { on: "face.bottom", center: [30, 20, 0], radius: "5 mm" } },
    },
  ],
})
