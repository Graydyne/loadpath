import { Schema } from "effect"
import { formatFactor } from "./format"
import { VERDICT_OUTCOMES, type VerdictOutcome } from "./results"

/*
 * The projects library: every study file in the projects folder (default ~/Documents/Loadpath),
 * and studies opened from elsewhere, which stay where they are. The study files are the truth;
 * the library only reads them (session-core projects/). The lobby and the project.* commands show
 * this view.
 */

/**
 * What the last run says, read from the results kept beside the study, never solved for:
 * - "unsolved": no results kept (never run, or they could not be read);
 * - "current": the kept run solved the study as it is saved now;
 * - "stale": the study changed after its last run;
 * - "unopened": current, but an older Loadpath kept it without how far the part moves. Opening the
 *   study works that out from the part, which this list does not load.
 */
export const ProjectVerdictSchema = Schema.Union([
  Schema.Struct({ state: Schema.Literal("unsolved") }),
  Schema.Struct({
    state: Schema.Literals(["current", "stale"]),
    outcome: Schema.Literals(VERDICT_OUTCOMES),
    /** The lowest trusted safety factor, when the run has one. */
    safetyFactor: Schema.NullOr(Schema.Finite),
    finishedAt: Schema.String,
  }),
  Schema.Struct({ state: Schema.Literal("unopened"), finishedAt: Schema.String }),
]).annotate({ identifier: "ProjectVerdict" })
export type ProjectVerdict = typeof ProjectVerdictSchema.Type

const OUTCOME_WORD: Readonly<Record<VerdictOutcome, string | null>> = {
  holds: "Holds",
  belowStandard: "Holds, below company standard",
  fails: "Fails",
  yields: "Yields",
  yieldsLocally: "Yields locally",
  buckles: "Buckles",
  unchecked: null,
  refused: null,
}

/** "Holds, safety factor 3.72"; "Not solved yet"; "Needs a re-run". One wording everywhere. */
export const projectVerdictText = (verdict: ProjectVerdict): string => {
  if (verdict.state === "unsolved") return "Not solved yet"
  if (verdict.state === "stale") return "Needs a re-run"
  if (verdict.state === "unopened") return "Open to see the verdict"
  const word = OUTCOME_WORD[verdict.outcome]
  if (word === null)
    return verdict.outcome === "refused" ? "No trusted result" : "Solved, no verdict"
  return verdict.safetyFactor === null
    ? word
    : `${word}, safety factor ${formatFactor(verdict.safetyFactor)}`
}

const ProjectBase = {
  /** The study file, absolute. */
  path: Schema.String,
  /** What the person calls it: the file's name without `.loadpath.json`. */
  name: Schema.String,
  /** Inside the projects folder, or opened from elsewhere and kept there. */
  where: Schema.Literals(["library", "elsewhere"]),
}

export const ProjectViewSchema = Schema.Union([
  Schema.Struct({
    state: Schema.Literal("ok"),
    ...ProjectBase,
    /** When the study file last changed (ISO). */
    changedAt: Schema.String,
    verdict: ProjectVerdictSchema,
    /** The cached picture of the part, by key (GET /thumb/:key.png), or null until it is made. */
    thumbnail: Schema.NullOr(Schema.String),
  }),
  /** Opened from elsewhere once, and no longer there. */
  Schema.Struct({ state: Schema.Literal("missing"), ...ProjectBase }),
  /** The file is there but is not a study Loadpath can read; `reason` says why in plain words. */
  Schema.Struct({
    state: Schema.Literal("damaged"),
    ...ProjectBase,
    changedAt: Schema.String,
    reason: Schema.String,
  }),
]).annotate({ identifier: "ProjectView" })
export type ProjectView = typeof ProjectViewSchema.Type

export const ProjectsViewSchema = Schema.Struct({
  /** The projects folder new studies are saved in. */
  folder: Schema.String,
  /** Most recently changed first; missing ones last. */
  projects: Schema.Array(ProjectViewSchema),
}).annotate({ identifier: "ProjectsView" })
export type ProjectsView = typeof ProjectsViewSchema.Type

/** What project.create and project.duplicate answer: the new study, and the tabs after it. */
export const ProjectMadeSchema = Schema.Struct({
  path: Schema.String,
  name: Schema.String,
}).annotate({ identifier: "ProjectMade" })
export type ProjectMade = typeof ProjectMadeSchema.Type

/** The study file name a project name is saved under. */
export const STUDY_SUFFIX = ".loadpath.json"

/** "Bracket" for ".../Bracket.loadpath.json". */
export const projectNameOf = (path: string): string =>
  (path.split(/[\\/]/).at(-1) ?? path).replace(/\.loadpath\.json$/i, "").replace(/\.json$/i, "")
