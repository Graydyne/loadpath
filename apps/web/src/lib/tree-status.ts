import type { RunStage } from "@loadpath/contracts"

/**
 * What a tree row's icon slot shows (DESIGN.md: status lives in the icon, never a pill):
 * its own icon, a spinner while its work runs, or a neutral check until the user looks at it.
 * Warnings keep their triangle at the row's end; they are not a status of the slot.
 */
export type RowStatus = "idle" | "busy" | "done-unseen"

/** Rows whose work a run does, and the stages that are that work. */
export const RUN_ROWS = {
  mesh: ["meshing"],
  results: ["solving", "checking-singularities", "post"],
} as const
export type RunRow = keyof typeof RUN_ROWS

export function rowStatus(
  row: RunRow,
  stage: RunStage | null,
  unseen: readonly RunRow[],
): RowStatus {
  if (stage !== null) {
    const stages: readonly RunStage[] = RUN_ROWS[row]
    if (stages.includes(stage)) return "busy"
    // Meshing is done once the run has moved on to a later stage.
    if (row === "mesh") return "done-unseen"
    return "idle"
  }
  return unseen.includes(row) ? "done-unseen" : "idle"
}
