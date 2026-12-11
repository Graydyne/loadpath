import {
  type CommandName,
  type Prerequisite,
  type PrerequisitesMet,
  firstMissing,
  prerequisiteReason,
} from "@loadpath/contracts"
import type { StudySnapshot } from "../protocol"

/*
 * The app's side of @loadpath/contracts' prerequisites: which steps the shown study has, read from
 * its snapshot, and the reason a button that sends a command is greyed out. The words are the
 * agent's refusal's, so the person and the agent are told the same thing.
 */

/** The pre-solve problem that says each missing item. */
const PROBLEM: Partial<Record<Prerequisite, string>> = {
  material: "NoMaterial",
  support: "NoSupports",
  load: "NoLoads",
}

/** Which steps the study in `snap` has. */
export const prerequisitesMet = (snap: StudySnapshot | null): PrerequisitesMet => {
  const has = (p: Prerequisite) =>
    snap !== null && !snap.problems.some((x) => x.code === PROBLEM[p])
  return {
    part: snap?.geometry.status === "loaded",
    material: has("material"),
    support: has("support"),
    load: has("load"),
    results: Boolean(snap?.results),
    freshResults: !(snap?.results?.stale ?? false),
    // The snapshot does not say whether an earlier run is kept; results.compare says so itself.
    earlierRun: true,
  }
}

/** Why a button that sends `name` can't yet, in the agent's words; null when nothing is missing. */
export const missingFor = (name: CommandName, snap: StudySnapshot | null): string | null => {
  const p = firstMissing(name, prerequisitesMet(snap))
  return p === null ? null : prerequisiteReason(p)
}

/** The reason for one step alone, for a button that needs only it. */
export const missingStep = (p: Prerequisite, snap: StudySnapshot | null): string | null =>
  prerequisitesMet(snap)[p] ? null : prerequisiteReason(p)
