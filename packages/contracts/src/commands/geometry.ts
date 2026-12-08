import { Effect, Schema, SchemaGetter } from "effect"
import { loadpathError } from "../errors"
import { commandText } from "../fix"
import { FaceIdSchema, ItemIdSchema } from "../geometry"
import { LengthUnitSchema } from "../length-units"
import { LengthSchema } from "../quantities"
import { issueFromError } from "../schema-util"
import { AnyQuerySchema, SelectorSchema } from "../selector"
import { target } from "./shared"

/* Geometry and named sets: import a part, look things up, name and remove sets. */

export const GeometryImportSchema = Schema.Struct({
  cmd: Schema.Literal("geometry.import"),
  path: Schema.NonEmptyString.annotate({
    description: "Path to a STEP file (.step/.stp), relative to the study folder or absolute.",
  }),
  units: Schema.optionalKey(
    LengthUnitSchema.annotate({
      description:
        "Read the file's lengths in this unit, whatever it declares: for a part whose size is off by a unit slip.",
    }),
  ),
})

/**
 * Opt-in shape healing of the current part: close gaps and remove slivers and tiny edges within
 * `tolerance`, write the result next to the study as "<name>.healed.step" and import it.
 */
export const GeometryHealSchema = Schema.Struct({
  cmd: Schema.Literal("geometry.heal"),
  tolerance: Schema.optionalKey(
    LengthSchema.annotate({
      description:
        'Largest gap or sliver width to close, e.g. "0.01 mm". Default: 1e-4 of the part\'s size (0.025 mm on a 250 mm part).',
    }),
  ),
})

const SetName = Schema.String.check(
  Schema.isPattern(/^[A-Za-z][A-Za-z0-9_.-]*$/, {
    message:
      'Set names start with a letter and use letters, digits, ".", "_" or "-", e.g. "holes.mount".',
  }),
)

export const SelectionNameSchema = Schema.Struct({
  cmd: Schema.Literal("selection.name"),
  name: SetName.annotate({
    description: 'Name for the set, e.g. "holes.mount". Re-using a name replaces the set.',
  }),
  target: target("The geometry to name. Each matched hole, boss or face becomes one member."),
})

export const SelectionRemoveSchema = Schema.Struct({
  cmd: Schema.Literal("selection.remove"),
  name: SetName.annotate({
    description:
      'The named set to delete, e.g. "holes.mount". Refused while a support, load or refinement targets it.',
  }),
})

/** A named set or an item, as a re-match report names it: {"item": "load-2"} or {"selection": "holes.mount"}. */
export const TargetRefSchema = Schema.Union([
  Schema.Struct({ selection: Schema.String }),
  Schema.Struct({
    item: ItemIdSchema,
    /** "direction": the faces a load's direction is taken from, not its target. */
    of: Schema.optionalKey(Schema.Literal("direction")),
  }),
])
export type TargetRef = typeof TargetRefSchema.Type

/**
 * Settle a target a re-import left waiting ("needs-confirmation") or lost: put it on `faces`,
 * usually one of the candidates the re-match report offered. Confirming a named set confirms the
 * items that target it.
 */
export const SelectionConfirmSchema = Schema.Struct({
  cmd: Schema.Literal("selection.confirm"),
  target: TargetRefSchema.annotate({
    description:
      'The waiting target, as the re-match report names it: {"item": "load-2"} or {"selection": "holes.mount"}.',
  }),
  faces: Schema.Union([
    Schema.Literal("best"),
    Schema.NonEmptyArray(FaceIdSchema),
    SelectorSchema,
  ]).annotate({
    description:
      'Where it belongs now: "best" for the report\'s best guess, a selector ("hole2", {"query": {"kind": "hole", "near": [x, y, z], "count": 1}}), or face ids from a candidate (["f12", "f13"]).',
  }),
})

const GeometryQueryDecoded = Schema.Struct({
  cmd: Schema.Literal("geometry.query"),
  target: Schema.optionalKey(Schema.toType(SelectorSchema)),
})

/**
 * `{"query": {...}}` at the top level is shorthand for `{"target": {"query": {...}}}`: it is what
 * agents naturally write, and it is unambiguous. Decoding folds it into `target`, so the decoded
 * command has one shape.
 */
export const GeometryQuerySchema = Schema.Struct({
  cmd: Schema.Literal("geometry.query"),
  target: Schema.optionalKey(
    target(
      "What to look up: a name, explicit ids or a query. Omit (and omit query) to list every derived feature (holes, bosses, named planar faces) and named set.",
    ),
  ),
  query: Schema.optionalKey(
    AnyQuerySchema.annotate({
      description:
        'Shorthand for target: {"query": ...}, e.g. {"kind": "hole", "smallest": 2} or the CadQuery-style ">Z[-2]". Use either target or query.',
    }),
  ),
}).pipe(
  Schema.decodeTo(GeometryQueryDecoded, {
    decode: SchemaGetter.transformEffect((input) => {
      if (input.query === undefined) return Effect.succeed(input)
      if (input.target !== undefined) {
        return Effect.fail(
          issueFromError(
            loadpathError(
              "InvalidCommand",
              'give "target" or "query", not both',
              targetOrQueryFix(),
              { path: ["query"] },
            ),
            input,
          ),
        )
      }
      return Effect.succeed({ cmd: input.cmd, target: { by: "query", query: input.query } })
    }),
    encode: SchemaGetter.transform((command) => command),
  }),
)

function targetOrQueryFix(): string {
  return `Drop one, e.g. ${commandText({ cmd: "geometry.query", query: { kind: "hole" } })}.`
}

/** This family's setup commands, in the order the command unions list them. */
export const GEOMETRY_SETUP = [
  SelectionNameSchema,
  SelectionRemoveSchema,
  SelectionConfirmSchema,
] as const

export type GeometryImport = typeof GeometryImportSchema.Type
export type GeometryHeal = typeof GeometryHealSchema.Type
export type SelectionName = typeof SelectionNameSchema.Type
export type SelectionRemove = typeof SelectionRemoveSchema.Type
export type SelectionConfirm = typeof SelectionConfirmSchema.Type
export type GeometryQuery = typeof GeometryQuerySchema.Type
