import { prerequisiteReason } from "@loadpath/contracts"
import type { Plot } from "../state/ui-store"

/** Why the 3D view is not drawing the result contour, or null when it is. */
export type ResultHidden = "no-results" | "plot-hidden" | "proposal" | "mesh-quality"

/**
 * The one reading of whether the result contour is drawn (Viewport) and so whether a tool
 * that reads it (probe, section) can work. `editing` is not an input: Probe leaves the editor,
 * and a section waits for it to close.
 */
export function resultHidden(v: {
  readonly results: boolean
  readonly plot: Plot | null
  readonly proposal: boolean
  readonly meshQuality: boolean
}): ResultHidden | null {
  if (!v.results) return "no-results"
  if (v.proposal) return "proposal"
  if (v.meshQuality) return "mesh-quality"
  if (v.plot === null) return "plot-hidden"
  return null
}

/** What a disabled result tool says, per reason. */
export const RESULT_HIDDEN_REASON: Readonly<Record<ResultHidden, string>> = {
  "no-results": prerequisiteReason("results"),
  proposal: "Answer the agent's proposal first.",
  "mesh-quality": "Hide the mesh quality plot first.",
  "plot-hidden": "Show a result plot first.",
}
