import type { FollowState } from "@loadpath/contracts"

/** study.follow's answer: what happens when the part's file changes, and a change waiting. */
export const formatFollow = (f: FollowState): string => {
  const file = f.watching ?? "the part's file"
  const when = f.autoRerun
    ? `When ${file} changes on disk, the study re-imports it and runs again on its own.`
    : `When ${file} changes on disk, the study offers to re-import and re-run; it does not run on its own.`
  const unwatched =
    f.watching === null
      ? " No part file is watched now: after each export, run with reimport: true."
      : ""
  const waiting =
    f.changed === null
      ? ""
      : ` ${f.changed.file} has changed since it was read: run with reimport: true to read it again.`
  return `${when}${unwatched}${waiting}`
}
