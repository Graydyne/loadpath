import { Schema } from "effect"
import { APP_COMMANDS } from "./commands/app"
import { BEAM_SETUP } from "./commands/beam"
import { CONNECTOR_SETUP } from "./commands/connector"
import { CONTACT_SETUP } from "./commands/contact"
import { IDEALISE_SETUP } from "./commands/idealise"
import { SHELL_SETUP } from "./commands/shell"
import { THERMAL_SETUP } from "./commands/thermal"
import {
  GEOMETRY_SETUP,
  GeometryHealSchema,
  GeometryImportSchema,
  GeometryQuerySchema,
} from "./commands/geometry"
import { LOAD_SETUP } from "./commands/load"
import { MARKUP_COMMANDS } from "./commands/markup"
import { DiagnosticsReportSchema } from "./commands/diagnostics"
import { MATERIAL_SETUP, MaterialSearchSchema } from "./commands/material"
import { MESH_SETUP, MeshGenerateSchema } from "./commands/mesh"
import { PROJECT_COMMANDS } from "./commands/project"
import { PROPOSAL_COMMANDS } from "./commands/proposal"
import { ReportExportSchema } from "./commands/report"
import { StudySampleSchema } from "./commands/sample"
import {
  ResultsCompareSchema,
  ResultsExportSchema,
  ResultsListSchema,
  ResultsProbeSchema,
  ResultsRenderSchema,
  ResultsSummarySchema,
} from "./commands/results"
import {
  AgentsPauseSchema,
  StandardsUseSchema,
  HistoryRedoSchema,
  HistoryUndoSchema,
  STUDY_SETUP,
  StudyCancelSchema,
  StudyFollowSchema,
  StudyCheckSchema,
  StudyCopySchema,
  StudyNewSchema,
  StudyOpenSchema,
  StudyRunSchema,
  StudySaveSchema,
  StudySweepSchema,
} from "./commands/study"
import { StudyConvergeSchema } from "./commands/study-converge"
import { SUPPORT_SETUP } from "./commands/support"
import { TAB_COMMANDS } from "./commands/tab"
import { SelectionSetSchema, ViewFocusSchema, ViewSetSchema } from "./commands/view"

/*
 * Every command, by family: each family's schemas live in commands/<family>.ts, and the unions
 * below compose them. A family adds a setup command to its own `<FAMILY>_SETUP` list, so agents
 * working on different families never edit one file together.
 */

export * from "./commands/app"
export * from "./commands/beam"
export * from "./commands/connector"
export * from "./commands/contact"
export * from "./commands/idealise"
export * from "./commands/shell"
export * from "./commands/thermal"
export * from "./commands/diagnostics"
export * from "./commands/geometry"
export * from "./commands/load"
export { type RemotePoint, RemotePointSchema, isPlacedPoint } from "./commands/shared"
export * from "./commands/markup"
export * from "./commands/material"
export * from "./commands/mesh"
export * from "./commands/project"
export * from "./commands/proposal"
export * from "./commands/report"
export * from "./commands/results"
export * from "./commands/sample"
export * from "./commands/study"
export * from "./commands/study-converge"
export * from "./commands/support"
export * from "./commands/tab"
export * from "./commands/view"

// ---------------------------------------------------------------------------------------------
// Unions and types

/** The setup commands study.apply folds: every mutating command except geometry.import. */
const SetupCommandUnion = Schema.Union([
  StudyNewSchema,
  ...GEOMETRY_SETUP,
  ...MATERIAL_SETUP,
  ...SUPPORT_SETUP,
  ...LOAD_SETUP,
  ...MESH_SETUP,
  ...STUDY_SETUP,
  // Declared ahead of their builds (docs/specs/*/00): refused with KindNotAvailable until then.
  ...CONTACT_SETUP,
  ...CONNECTOR_SETUP,
  ...THERMAL_SETUP,
  ...SHELL_SETUP,
  ...BEAM_SETUP,
  ...IDEALISE_SETUP,
]).annotate({ identifier: "SetupCommand" })
/* The command unions are named so the types that hold a command stay small enough to write. */
export interface SetupCommandCodec extends Schema.Union<typeof SetupCommandUnion.members> {}
export const SetupCommandSchema: SetupCommandCodec = SetupCommandUnion

/**
 * Apply setup commands as one change: they are folded over the study in memory and committed
 * once (one undo step), or, if any fails, nothing changes and the error names its index.
 * `dryRun` answers as if applied but commits nothing.
 */
export const StudyApplySchema = Schema.Struct({
  cmd: Schema.Literal("study.apply"),
  commands: Schema.NonEmptyArray(SetupCommandSchema).annotate({
    description: "Setup commands, applied in order as one change.",
  }),
  dryRun: Schema.optionalKey(
    Schema.Boolean.annotate({
      description: "true to answer as if applied without changing the study. Default false.",
    }),
  ),
  propose: Schema.optionalKey(
    Schema.Boolean.annotate({
      description:
        "true to show the change to the person as a proposal on the model and change nothing until they accept it. Default false.",
    }),
  ),
}).check(
  Schema.makeFilter(
    (c) => !(c.dryRun === true && c.propose === true) || 'give "dryRun" or "propose", not both',
  ),
)

const MutatingCommandUnion = Schema.Union([
  GeometryImportSchema,
  StudyNewSchema,
  ...GEOMETRY_SETUP,
  ...MATERIAL_SETUP,
  ...SUPPORT_SETUP,
  ...LOAD_SETUP,
  ...MESH_SETUP,
  ...STUDY_SETUP,
  // Declared ahead of their builds (docs/specs/*/00): refused with KindNotAvailable until then.
  ...CONTACT_SETUP,
  ...CONNECTOR_SETUP,
  ...THERMAL_SETUP,
  ...SHELL_SETUP,
  ...BEAM_SETUP,
  ...IDEALISE_SETUP,
]).annotate({ identifier: "MutatingCommand" })
export interface MutatingCommandCodec extends Schema.Union<typeof MutatingCommandUnion.members> {}
export const MutatingCommandSchema: MutatingCommandCodec = MutatingCommandUnion

/** Every command that is not a setup change: reads, jobs, files, history moves, session control. */
const SessionCommandUnion = Schema.Union([
  GeometryQuerySchema,
  GeometryHealSchema,
  MaterialSearchSchema,
  StudyCheckSchema,
  StudyRunSchema,
  MeshGenerateSchema,
  ResultsSummarySchema,
  ResultsProbeSchema,
  ResultsRenderSchema,
  ResultsListSchema,
  ResultsCompareSchema,
  ResultsExportSchema,
  StudySweepSchema,
  StudyConvergeSchema,
  ReportExportSchema,
  StudySaveSchema,
  StudyOpenSchema,
  StudyCopySchema,
  StudySampleSchema,
  HistoryUndoSchema,
  HistoryRedoSchema,
  AgentsPauseSchema,
  StandardsUseSchema,
  StudyCancelSchema,
  StudyFollowSchema,
  StudyApplySchema,
  ViewFocusSchema,
  ViewSetSchema,
  SelectionSetSchema,
  ...MARKUP_COMMANDS,
  ...PROPOSAL_COMMANDS,
  DiagnosticsReportSchema,
  ...TAB_COMMANDS,
  ...PROJECT_COMMANDS,
  ...APP_COMMANDS,
]).annotate({ identifier: "SessionCommand" })
export interface SessionCommandCodec extends Schema.Union<typeof SessionCommandUnion.members> {}
export const SessionCommandSchema: SessionCommandCodec = SessionCommandUnion

const CommandUnion = Schema.Union([MutatingCommandSchema, SessionCommandSchema]).annotate({
  identifier: "Command",
})
export interface CommandCodec extends Schema.Union<typeof CommandUnion.members> {}
export const CommandSchema: CommandCodec = CommandUnion

export type SetupCommand = typeof SetupCommandSchema.Type
export type StudyApply = typeof StudyApplySchema.Type

export type MutatingCommand = typeof MutatingCommandSchema.Type
export type SessionCommand = typeof SessionCommandSchema.Type
export type Command = typeof CommandSchema.Type
/** The JSON form of a command, as sent over the wire and stored in files. */
export type CommandJson = typeof CommandSchema.Encoded
export type MutatingCommandJson = typeof MutatingCommandSchema.Encoded

export type CommandName = Command["cmd"]
export type MutatingCommandName = MutatingCommand["cmd"]
export type SessionCommandName = SessionCommand["cmd"]

/** Encode a decoded command back to its JSON form (unit strings as the author wrote them). */
export const encodeCommand = (command: Command): CommandJson =>
  Schema.encodeSync(CommandSchema)(command)
