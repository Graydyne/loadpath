import { Schema } from "effect"
import { kindEntry } from "../kinds"
import { LengthSchema } from "../quantities"
import { SelectorSchema } from "../selector"
import { OptionalName } from "./shared"

/** shell.set: docs/specs/loads-elements-results/11-shells-surface-step.md */
export const ShellSetSchema = Schema.Struct({
  cmd: Schema.Literal("shell.set"),
  target: Schema.Union([Schema.Literal("all"), SelectorSchema]),
  thickness: LengthSchema,
  /** Where the CAD surface sits in the wall. Surface models are usually mid-surfaces. */
  surface: Schema.optionalKey(Schema.Literals(["mid", "top", "bottom"])),
  name: OptionalName,
}).annotate({ description: "Thickness of shell faces. Later items win where targets overlap." })
export type ShellSet = typeof ShellSetSchema.Type

export const SHELL_KIND = kindEntry({
  schema: ShellSetSchema,
  available: false,
  noun: "a shell thickness",
  when: "Thin walls modelled as surfaces with a thickness: sheet metal, a surface STEP.",
  examples: [{ cmd: "shell.set", target: "all", thickness: "1.5 mm" }],
})

export const SHELL_SETUP = [ShellSetSchema] as const
