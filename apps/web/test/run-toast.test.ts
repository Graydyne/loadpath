import { describe, expect, it } from "vitest"
import { runCancelledToast, runFinishedToast } from "../src/lib/run-toast"

// The toast is the only word about a run that ends while the window is elsewhere; it must name
// the job that ended.

describe("run outcome toasts", () => {
  it("says how long a finished run took", () => {
    expect(runFinishedToast(0, 41_000)).toBe("Study solved in 41 s")
    expect(runFinishedToast(null, 41_000)).toBe("Study solved")
  })

  it("names the job that was cancelled, and whether the last results survive", () => {
    expect(runCancelledToast("run", true)).toBe("Run cancelled. The last results are kept.")
    expect(runCancelledToast("sweep", true)).toBe("Sweep cancelled. The last results are kept.")
    expect(runCancelledToast("sweep", false)).toBe("Sweep cancelled.")
  })
})
