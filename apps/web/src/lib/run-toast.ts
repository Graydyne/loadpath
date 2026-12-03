import { formatDuration } from "./format"

/*
 * What the toast says when a run or sweep ends. The verdict card says the rest; the toast is for
 * a run that ends while the window is elsewhere.
 */

/** "Study solved in 41 s". */
export const runFinishedToast = (startedAt: number | null, endedAt: number): string =>
  startedAt === null ? "Study solved" : `Study solved in ${formatDuration(endedAt - startedAt)}`

/** "Sweep cancelled. The last results are kept." Names the job the event names. */
export const runCancelledToast = (kind: "run" | "sweep", kept: boolean): string =>
  `${kind === "run" ? "Run" : "Sweep"} cancelled.${kept ? " The last results are kept." : ""}`
