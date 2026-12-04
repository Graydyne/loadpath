import { describe, expect, it } from "vitest"
import { runCancelledToast } from "../src/lib/run-toast"

// The toast is the only word about a run that ends while the window is elsewhere; it must name
// the job that ended.

describe("run outcome toasts", () => {
  it("names the job that was cancelled, and whether the last results survive", () => {
    expect(runCancelledToast("run", true)).toBe("Run cancelled. The last results are kept.")
    expect(runCancelledToast("sweep", true)).toBe("Sweep cancelled. The last results are kept.")
    expect(runCancelledToast("sweep", false)).toBe("Sweep cancelled.")
  })
})
