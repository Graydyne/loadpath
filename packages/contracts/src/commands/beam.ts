import { Schema } from "effect"
import { DirectionSchema } from "../direction"
import { kindEntry } from "../kinds"
import { LengthSchema } from "../quantities"
import { SelectorSchema } from "../selector"
import { OptionalName } from "./shared"

/** beam.set: docs/specs/loads-elements-results/14-beams-trusses.md */
const L = LengthSchema
export const SectionSchema = Schema.Union([
  Schema.Struct({ shape: Schema.Literal("rect"), width: L, height: L }),
  Schema.Struct({ shape: Schema.Literal("round"), diameter: L }),
  Schema.Struct({ shape: Schema.Literal("pipe"), outer: L, wall: L }),
  Schema.Struct({ shape: Schema.Literal("box"), width: L, height: L, wall: L }),
  Schema.Struct({ shape: Schema.Literal("i"), width: L, height: L, web: L, flange: L }),
  Schema.Struct({ shape: Schema.Literal("channel"), width: L, height: L, web: L, flange: L }),
  Schema.Struct({ shape: Schema.Literal("angle"), width: L, height: L, thickness: L }),
  Schema.Struct({ shape: Schema.Literal("fromGeometry") }),
  Schema.Struct({ shape: Schema.Literal("library"), id: Schema.String }),
]).annotate({ identifier: "Section" })
export type Section = typeof SectionSchema.Type

/** True when a section's walls fit inside it: a pipe's wall under half its diameter, and so on. */
export const sectionDimensionsValid = (s: Section): true | string => {
  switch (s.shape) {
    case "pipe":
      return (
        s.wall.value < s.outer.value / 2 || "A pipe's wall must be under half its outer diameter."
      )
    case "box":
      return (
        s.wall.value < Math.min(s.width.value, s.height.value) / 2 ||
        "A box section's wall must be under half its width and height."
      )
    case "i":
    case "channel":
      return (
        (s.web.value < s.width.value && 2 * s.flange.value < s.height.value) ||
        "The web must be thinner than the width, and the flanges together thinner than the height."
      )
    case "angle":
      return (
        s.thickness.value < Math.min(s.width.value, s.height.value) ||
        "An angle's thickness must be under its leg lengths."
      )
    case "rect":
    case "round":
    case "fromGeometry":
    case "library":
      return true
  }
}

export const BeamSetSchema = Schema.Struct({
  cmd: Schema.Literal("beam.set"),
  target: Schema.Union([Schema.Literal("all"), SelectorSchema]),
  section: SectionSchema,
  as: Schema.optionalKey(Schema.Literals(["beam", "truss"])),
  up: Schema.optionalKey(DirectionSchema),
  name: OptionalName,
}).check(Schema.makeFilter((b) => sectionDimensionsValid(b.section)))
export type BeamSet = typeof BeamSetSchema.Type

export const BEAM_KIND = kindEntry({
  schema: BeamSetSchema,
  available: false,
  noun: "a beam section",
  when: "Long straight members modelled as lines with a section: frames, trusses, racks.",
  examples: [
    {
      cmd: "beam.set",
      target: "all",
      section: { shape: "pipe", outer: "48.3 mm", wall: "3.2 mm" },
    },
  ],
})

export const BEAM_SETUP = [BeamSetSchema] as const
