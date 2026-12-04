import type { Study } from "@loadpath/study"

/*
 * Study revisions: each distinct study state gets a number the first time it is seen. States are
 * immutable and history keeps the same objects, so undoing back to a study gives its revision
 * again; that is what lets "undo back to the saved study" count as saved.
 */

export type RevisionOf = (study: Study) => number

export const createRevisions = (): RevisionOf => {
  const known = new WeakMap<Study, number>()
  let last = 0
  return (study) => {
    const seen = known.get(study)
    if (seen !== undefined) return seen
    last += 1
    known.set(study, last)
    return last
  }
}
