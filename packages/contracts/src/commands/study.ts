import { Schema, Struct } from "effect"
import { AnalysisInputSchema, CRITERION_FIELDS, CRITERION_KEYS } from "../analysis"
import { commandText } from "../fix"
import { ItemIdSchema, UpAxisSchema } from "../geometry"
import { GoalSchema } from "../goal"
import { ExpectationsSchema } from "../intent"
import { OptionalName } from "./shared"

/*
 * The study as a whole: start over, settings and criteria, item edits, runs, sweeps, files,
 * history moves and session control.
 */

/**
 * Start over on the same part: clears named sets, material, supports, loads, refinements, mesh
 * settings, criteria and the study name. Geometry and history stay (history is the audit trail),
 * and it is one undoable change like any other.
 */
export const StudyNewSchema = Schema.Struct({ cmd: Schema.Literal("study.new") })

/**
 * Every criterion, optional. Criteria stay flat; the study parses them into its analysis type's
 * criteria and refuses a key that type does not judge by. Made from CRITERION_FIELDS, so a new
 * criterion reaches study.set without a second list to keep in step.
 */
const CRITERION_INPUTS = Struct.map(CRITERION_FIELDS, Schema.optionalKey)

export const StudySetSchema = Schema.Struct({
  cmd: Schema.Literal("study.set"),
  name: OptionalName,
  analysis: Schema.optionalKey(AnalysisInputSchema),
  ...CRITERION_INPUTS,
  up: Schema.optionalKey(UpAxisSchema),
}).check(
  Schema.makeFilter(
    (s) =>
      Object.keys(s).some((k) => k !== "cmd") ||
      `study.set needs at least one of "name", "analysis", ${CRITERION_KEYS.map((k) => `"${k}"`).join(", ")}, "up".`,
  ),
)

/**
 * The design goal: one quantity to minimise or maximise across versions of the part, while the
 * study's criteria hold. Each run of a new version is then a candidate, and the best trusted one
 * that meets every criterion is named. null clears it. The study's type must produce the quantity.
 */
export const StudyGoalSchema = Schema.Struct({
  cmd: Schema.Literal("study.goal"),
  goal: Schema.NullOr(GoalSchema),
})

const ITEM_ID = ItemIdSchema

export const ItemUpdateSchema = Schema.Struct({
  cmd: Schema.Literal("item.update"),
  id: ITEM_ID,
  patch: Schema.Record(Schema.String, Schema.Unknown)
    .check(
      Schema.makeFilter(
        (p) => Object.keys(p).length > 0 || "patch is empty; give the fields to change.",
      ),
      Schema.makeFilter(
        (p) =>
          !("cmd" in p || "id" in p) ||
          'patch cannot change "cmd" or "id"; remove the item and add a new one instead.',
      ),
    )
    .annotate({
      description:
        'Fields to change, using the same names and formats as the command that created the item, e.g. {"value": "750 N"} or {"target": "hole2"}.',
    }),
})

export const ItemRemoveSchema = Schema.Struct({
  cmd: Schema.Literal("item.remove"),
  id: ITEM_ID,
})

export const ItemSuppressSchema = Schema.Struct({
  cmd: Schema.Literal("item.suppress"),
  id: ITEM_ID,
  suppressed: Schema.Boolean.annotate({
    description:
      "true to leave the item out of the solve (kept in the study), false to restore it.",
  }),
})

/**
 * The pre-solve checks and the setup in words. With `expect`, the request's facts, each one the
 * setup does not match is a problem too.
 */
export const StudyCheckSchema = Schema.Struct({
  cmd: Schema.Literal("study.check"),
  expect: Schema.optionalKey(ExpectationsSchema),
})

/**
 * Mesh and solve. With `reimport`, read the part's file again first, as geometry.import does:
 * supports and loads re-match, and any that do not stop the run with their fix.
 */
export const StudyRunSchema = Schema.Struct({
  cmd: Schema.Literal("study.run"),
  reimport: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "true: read the part's file again first (after it was re-exported); supports and loads re-match, and any that do not stop the run with their fix.",
    }),
  ),
})

export const SweepParameterSchema = Schema.Union([
  Schema.Struct({
    item: ITEM_ID,
    field: Schema.NonEmptyString.annotate({ description: 'The item field to vary, e.g. "value".' }),
  }),
  Schema.Struct({
    solidcraft: Schema.NonEmptyString.annotate({
      description: 'A SolidCraft parameter name, e.g. "wall_thickness".',
    }),
  }),
])

export const StudySweepSchema = Schema.Struct({
  cmd: Schema.Literal("study.sweep"),
  parameter: SweepParameterSchema.annotate({
    description:
      'What to vary: an item field {"item": "load-1", "field": "value"} or a SolidCraft parameter {"solidcraft": "wall_thickness"}.',
  }),
  values: Schema.NonEmptyArray(Schema.Union([Schema.String, Schema.Finite])).annotate({
    description:
      'Values to try, in the same format the field takes, e.g. ["250 N", "500 N", "750 N"]. The server enforces the user\'s sweep size limit.',
  }),
})

export const StudySaveSchema = Schema.Struct({
  cmd: Schema.Literal("study.save"),
  path: Schema.optionalKey(
    Schema.NonEmptyString.annotate({
      description: "Where to write the *.loadpath.json file; omit to save over the current file.",
    }),
  ),
})

export const StudyOpenSchema = Schema.Struct({
  cmd: Schema.Literal("study.open"),
  path: Schema.NonEmptyString.annotate({ description: "A *.loadpath.json study file." }),
})

/**
 * Copy the open study's setup into a new study file and open the copy. With `analysis`, the copy
 * is of that type and keeps only what the type accepts; the answer says what was dropped.
 */
export const StudyCopySchema = Schema.Struct({
  cmd: Schema.Literal("study.copy"),
  path: Schema.NonEmptyString.annotate({
    description: "Where to write the copy's *.loadpath.json, relative to the study folder.",
  }),
  name: OptionalName,
  analysis: Schema.optionalKey(AnalysisInputSchema),
})

const HistoryEntryIdSchema = Schema.String.check(
  Schema.isPattern(/^h-[1-9][0-9]*$/, {
    message: 'History entry ids look like "h-3"; take one from the study history.',
  }),
)

/** `steps` and `to` are two ways to say how far to move; giving both is ambiguous. */
const historyMove = <C extends "history.undo" | "history.redo">(cmd: C, verb: string) =>
  Schema.Struct({
    cmd: Schema.Literal(cmd),
    steps: Schema.optionalKey(
      Schema.Int.check(Schema.isGreaterThanOrEqualTo(1)).annotate({
        description: `How many changes to ${verb} in one step (default 1).`,
      }),
    ),
    to: Schema.optionalKey(
      HistoryEntryIdSchema.annotate({
        description: `A history entry id, e.g. "h-4": ${verb} every change up to and including it in one step.`,
      }),
    ),
  }).check(
    Schema.makeFilter((c) => c.steps === undefined || c.to === undefined || stepsOrToMessage(cmd)),
  )

export const HistoryUndoSchema = historyMove("history.undo", "undo")
export const HistoryRedoSchema = historyMove("history.redo", "redo")

/**
 * Pause or resume every agent connected to this session. While paused, commands from authors of
 * kind "agent" fail with AgentsPaused; people keep working. Only a person can send it.
 */
export const AgentsPauseSchema = Schema.Struct({
  cmd: Schema.Literal("agents.pause"),
  paused: Schema.Boolean.annotate({
    description: "true to pause agents, false to let them continue.",
  }),
})

/**
 * Choose the company standards file every study follows, in place of the one found by walking up
 * from the study's folder; null goes back to finding it. Only a person can send it: an agent never
 * picks the rules it is judged by.
 */
export const StandardsUseSchema = Schema.Struct({
  cmd: Schema.Literal("standards.use"),
  path: Schema.NullOr(
    Schema.NonEmptyString.annotate({
      description: "The loadpath.standards.json file to follow; null to find it next to the study.",
    }),
  ),
})

/**
 * Cancel the running mesh or solve (study.run or study.sweep): its child processes are killed,
 * its scratch files removed, and the study and last results stay as they were before it. Allowed
 * while Busy, from people and agents. Never recorded in history.
 */
export const StudyCancelSchema = Schema.Struct({ cmd: Schema.Literal("study.cancel") })

/**
 * Whether the study re-imports its part and runs again on its own when the part's file changes on
 * disk (true), or only offers to (false). Kept beside the study, never in it or its history.
 */
export const StudyFollowSchema = Schema.Struct({
  cmd: Schema.Literal("study.follow"),
  autoRerun: Schema.Boolean.annotate({
    description:
      "true: when the part's file changes on disk, re-import it and run again on its own; false: only offer to.",
  }),
})

function stepsOrToMessage(cmd: "history.undo" | "history.redo"): string {
  return `give "steps" or "to", not both, e.g. ${commandText({ cmd, steps: 2 })}.`
}

/** This family's setup commands (after study.new), in the order the command unions list them. */
export const STUDY_SETUP = [
  StudySetSchema,
  StudyGoalSchema,
  ItemUpdateSchema,
  ItemRemoveSchema,
  ItemSuppressSchema,
] as const

export type StudyNew = typeof StudyNewSchema.Type
export type StudySet = typeof StudySetSchema.Type
export type StudyGoal = typeof StudyGoalSchema.Type
export type ItemUpdate = typeof ItemUpdateSchema.Type
export type ItemRemove = typeof ItemRemoveSchema.Type
export type ItemSuppress = typeof ItemSuppressSchema.Type
export type StudyCheck = typeof StudyCheckSchema.Type
export type StudySweep = typeof StudySweepSchema.Type
export type StudySave = typeof StudySaveSchema.Type
export type StudyOpen = typeof StudyOpenSchema.Type
export type StudyCopy = typeof StudyCopySchema.Type
export type HistoryUndo = typeof HistoryUndoSchema.Type
export type HistoryRedo = typeof HistoryRedoSchema.Type
export type AgentsPause = typeof AgentsPauseSchema.Type
export type StandardsUse = typeof StandardsUseSchema.Type
export type StudyCancel = typeof StudyCancelSchema.Type
export type StudyRun = typeof StudyRunSchema.Type
export type StudyFollow = typeof StudyFollowSchema.Type
