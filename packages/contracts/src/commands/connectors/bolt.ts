import { Schema } from "effect"
import { BOLT_GRADES, BOLT_SIZES, proofLoad, proofLoadWords } from "../../bolts"
import { kindEntry } from "../../kinds"
import { ForceSchema } from "../../quantities"
import { OptionalName, target } from "../shared"

/**
 * docs/specs/assemblies/08-bolt-connector.md; `preload` is 09's: a force (PRD decision 1), never a
 * torque or a share of the proof load, and never above the proof load of its size and class.
 */
export const ConnectorBoltSchema = Schema.Struct({
  cmd: Schema.Literal("connector.add"),
  kind: Schema.Literal("bolt"),
  through: target("The coaxial holes the bolt passes through, head side first."),
  into: Schema.optionalKey(target("A tapped hole the bolt screws into, instead of a nut.")),
  size: Schema.Literals(BOLT_SIZES),
  grade: Schema.optionalKey(Schema.Literals(BOLT_GRADES)),
  preload: Schema.optionalKey(
    ForceSchema.annotate({
      description:
        'Clamp force the person gave, e.g. "16 kN"; at most the proof load. Never guess.',
    }),
  ),
  name: OptionalName,
}).check(
  Schema.makeFilter((c) => {
    if (c.preload === undefined) return true
    const grade = c.grade ?? "8.8"
    return (
      c.preload.value <= proofLoad(c.size, grade) ||
      `${c.preload.text} is above ${proofLoadWords(c.size, grade)}: give a preload at or below it, or a larger size or stronger class.`
    )
  }),
)

export const BOLT_KIND = kindEntry({
  schema: ConnectorBoltSchema,
  available: true,
  noun: "a bolt",
  when: "A metric bolt with a nut through holes that line up in two or more parts.",
  examples: [{ cmd: "connector.add", kind: "bolt", through: "holes.mount", size: "M8" }],
})
