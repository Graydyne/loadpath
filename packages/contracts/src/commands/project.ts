import { Schema } from "effect"
import { SampleNameSchema } from "../samples"

/*
 * The projects library (contracts projects.ts). Answered by the workspace that holds the tabs and
 * the library (the desktop app, `loadpath serve`); a study session refuses them with NoTabs.
 */

/**
 * A project's name as the person types it: it becomes the study's file name, so it has no
 * slashes, colons or control characters, and fits a file name with its results folder beside it.
 * Any script is fine ("支架", "Kühlkörper").
 */
export const ProjectNameSchema = Schema.Trim.check(
  Schema.isMinLength(1, { message: "A project needs a name." }),
  Schema.isMaxLength(120, { message: "Keep the name under 120 characters." }),
  Schema.isPattern(/^[^/\\:\p{Cc}]+$/u, {
    message: "A project name cannot have /, \\, : or control characters.",
  }),
  Schema.makeFilter((s: string) => !s.startsWith(".") || "A project name cannot start with a dot."),
).annotate({ description: 'The project\'s name, e.g. "Bracket v2".' })

const ProjectPathSchema = Schema.NonEmptyString.annotate({
  description: "The project's study file, as project.list names it.",
})

export const ProjectListSchema = Schema.Struct({
  cmd: Schema.Literal("project.list"),
  query: Schema.optionalKey(
    Schema.String.annotate({ description: "Only projects whose name has these words." }),
  ),
})

export const ProjectOpenSchema = Schema.Struct({
  cmd: Schema.Literal("project.open"),
  path: ProjectPathSchema,
})

export const ProjectCreateSchema = Schema.Struct({
  cmd: Schema.Literal("project.create"),
  step: Schema.optionalKey(
    Schema.NonEmptyString.annotate({
      description: "A STEP part to start from; it is copied into the projects folder.",
    }),
  ),
  sample: Schema.optionalKey(SampleNameSchema),
  name: Schema.optionalKey(ProjectNameSchema),
}).check(
  Schema.makeFilter(
    (c) => (c.step === undefined) !== (c.sample === undefined) || 'give "step" or "sample"',
  ),
)

export const ProjectRenameSchema = Schema.Struct({
  cmd: Schema.Literal("project.rename"),
  path: ProjectPathSchema,
  name: ProjectNameSchema,
})

export const ProjectDuplicateSchema = Schema.Struct({
  cmd: Schema.Literal("project.duplicate"),
  path: ProjectPathSchema,
  name: Schema.optionalKey(ProjectNameSchema),
})

export const ProjectDeleteSchema = Schema.Struct({
  cmd: Schema.Literal("project.delete"),
  path: ProjectPathSchema,
})

export const PROJECT_COMMANDS = [
  ProjectListSchema,
  ProjectOpenSchema,
  ProjectCreateSchema,
  ProjectRenameSchema,
  ProjectDuplicateSchema,
  ProjectDeleteSchema,
] as const

export type ProjectList = typeof ProjectListSchema.Type
export type ProjectOpen = typeof ProjectOpenSchema.Type
export type ProjectCreate = typeof ProjectCreateSchema.Type
export type ProjectRename = typeof ProjectRenameSchema.Type
export type ProjectDuplicate = typeof ProjectDuplicateSchema.Type
export type ProjectDelete = typeof ProjectDeleteSchema.Type
export type ProjectCommand = (typeof PROJECT_COMMANDS)[number]["Type"]

/** A command that is one of the project.* commands. */
export const isProjectCommand = Schema.is(Schema.Union(PROJECT_COMMANDS))
