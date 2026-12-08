import type { JobKind } from "@loadpath/contracts"

/**
 * The jobs that mesh and solve the study, by the word the app calls them ("Cancel mesh study");
 * null for the others. They report stages, and the app offers to cancel them. Keyed by every job
 * kind, so a new kind must say whether it is one.
 */
const STUDY_JOB: Readonly<Record<JobKind, string | null>> = {
  run: "run",
  sweep: "sweep",
  converge: "mesh study",
  mesh: null,
  import: null,
  open: null,
  report: null,
}

/** The study job's word for `kind` ("run", "sweep", "mesh study"), or null when it is not one. */
export const studyJob = (kind: JobKind | null | undefined): string | null =>
  kind === null || kind === undefined ? null : STUDY_JOB[kind]
