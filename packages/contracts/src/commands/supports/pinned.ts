import { Schema } from "effect"
import { kindEntry } from "../../kinds"
import { OptionalName, supportOrLoadTarget } from "../shared"

export const PinnedSupportSchema = Schema.Struct({
  cmd: Schema.Literal("support.add"),
  kind: Schema.Literal("pinned"),
  target: supportOrLoadTarget("The faces to hold."),
  name: OptionalName,
})

export const PINNED_KIND = kindEntry({
  schema: PinnedSupportSchema,
  available: true,
  noun: "a pinned support",
  when: "A hole on a pin or bolt that lets it turn about its axis only.",
  examples: [{ cmd: "support.add", kind: "pinned", target: "hole2" }],
})
