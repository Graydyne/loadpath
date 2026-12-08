import type { UpdateView } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { updateLine } from "../src/lib/update-line"

const at = (update: UpdateView["update"]): UpdateView => ({ running: "0.1.0", update })

describe("the update line", () => {
  it("stays quiet unless an update is ready or restarting", () => {
    for (const update of [
      { state: "off", reason: "Run from source." },
      { state: "idle", checkedAt: null },
      { state: "checking" },
      { state: "available", version: "0.2.0" },
      { state: "downloading", version: "0.2.0", percent: 40 },
      { state: "failed", error: "offline", retryAt: "2026-12-07T11:00:00.000Z" },
    ] as const)
      expect(updateLine(at(update), null)).toBeNull()
    expect(updateLine(null, null)).toBeNull()
  })

  it("says the version and offers Restart", () => {
    expect(updateLine(at({ state: "ready", version: "0.2.0", asked: null }), null)).toEqual({
      key: "ready 0.2.0 ",
      text: "Update ready: Loadpath 0.2.0. Restart to update.",
      offer: { later: "Later" },
    })
  })

  it("names the agent that asked, and comes back when it asks again", () => {
    const first = updateLine(
      at({ state: "ready", version: "0.2.0", asked: { by: "Claude", at: "t1" } }),
      null,
    )
    expect(first?.text).toBe("Claude asks to restart Loadpath to update to 0.2.0.")
    expect(first?.offer).toEqual({ later: "Not now" })
    const again = updateLine(
      at({ state: "ready", version: "0.2.0", asked: { by: "Claude", at: "t2" } }),
      null,
    )
    expect(again?.key).not.toBe(first?.key)
  })

  it("says why a restart did not go ahead, in place of the offer", () => {
    expect(
      updateLine(at({ state: "ready", version: "0.2.0", asked: null }), "Bracket is running.")
        ?.text,
    ).toBe("Bracket is running.")
  })

  it("has nothing to press while it restarts", () => {
    expect(updateLine(at({ state: "restarting", version: "0.2.0" }), null)).toEqual({
      key: "restarting 0.2.0",
      text: "Restarting to install Loadpath 0.2.0.",
      offer: null,
    })
  })
})
