import {
  type Applied,
  type ItemId,
  type SetupCommand,
  type StudyApplied,
} from "@loadpath/contracts"
import {
  type AppliedBatch,
  type Recorded,
  type Study,
  checkStudy,
  describeEntry,
  historySnapshot,
  itemSnapshot,
  selectionSnapshot,
} from "@loadpath/study"

/*
 * What a setup change answers: one command's `Applied`, and a batch's `StudyApplied`, the same
 * whether the batch was committed, dry-run, proposed or accepted.
 */

export const appliedStep = (entry: Recorded, created: readonly ItemId[]): Applied => ({
  entry: historySnapshot(entry),
  change: entry.sentence,
  sentence: describeEntry(entry),
  created,
})

/** The named sets a batch named, as the snapshot shows them. */
const namedSets = (study: Study, commands: readonly SetupCommand[]) => {
  const names = new Set(commands.flatMap((c) => (c.cmd === "selection.name" ? [c.name] : [])))
  return study.selections.filter((s) => names.has(s.name)).map(selectionSnapshot)
}

/** study.apply's answer for `batch`: each step, the items and sets it made, the check after it. */
export const batchApplied = (
  batch: AppliedBatch,
  commands: readonly SetupCommand[],
  extra: Pick<StudyApplied, "dryRun" | "proposal">,
): StudyApplied => {
  const { study, steps } = batch
  const created = new Set(steps.flatMap((s) => s.created))
  return {
    ...extra,
    applied: steps.map((s) => appliedStep(s.entry, s.created)),
    items: study.items.filter((i) => created.has(i.id)).map((i) => itemSnapshot(study, i)),
    selections: namedSets(study, commands),
    problems: checkStudy(study),
  }
}
