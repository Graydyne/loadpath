import { resultsDirOf } from "../kept-results.ts"
import { lastRunPathOf } from "../last-run.ts"
import { markupsPathOf } from "@loadpath/study"

/*
 * A study's files: the study file and what lives beside it under its name. Rename, duplicate and
 * delete move them together, so a project never loses its results or notes on the way.
 */

/** The study file first, then its kept results folder, last run and review notes. */
export const studyFilesOf = (studyPath: string): readonly string[] => [
  studyPath,
  resultsDirOf(studyPath),
  lastRunPathOf(studyPath),
  markupsPathOf(studyPath),
]
