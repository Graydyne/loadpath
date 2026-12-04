/*
 * What the toast says when a run or sweep is cancelled. A finished run has no toast: the activity
 * pill says it, once (one notice per event).
 */

/** "Sweep cancelled. The last results are kept." Names the job the event names. */
export const runCancelledToast = (kind: "run" | "sweep", kept: boolean): string =>
  `${kind === "run" ? "Run" : "Sweep"} cancelled.${kept ? " The last results are kept." : ""}`
