import type { UpdateView } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { actionLabel, updatePill } from "../src/lib/update-pill"

const at = (update: UpdateView["update"]): UpdateView => ({ running: "0.1.0", update })
const RETRY_AT = "2026-12-07T11:00:00.000Z"
const NOTES = "https://github.com/Graydyne/loadpath/releases/tag/v0.2.0"

describe("the update button in the title bar", () => {
  it("shows nothing while up to date, checking, off, or after a failed check", () => {
    for (const update of [
      { state: "off", reason: "Run from source." },
      { state: "idle", checkedAt: null },
      { state: "idle", checkedAt: RETRY_AT },
      { state: "checking" },
      { state: "failed", stage: "check", error: "offline", retryAt: RETRY_AT },
    ] as const)
      expect(updatePill(at(update), null), update.state).toBeNull()
    expect(updatePill(null, null)).toBeNull()
  })

  it("offers an available version: Install first, then Skip this version and Later", () => {
    const pill = updatePill(at({ state: "available", version: "0.2.0" }), null)
    expect(pill).toMatchObject({
      label: "Update available",
      title: "Loadpath 0.2.0 is available.",
      detail: "You have 0.1.0.",
      notes: NOTES,
      actions: ["install", "skip", "later"],
    })
    expect(pill?.actions.map((a) => actionLabel(a, pill))).toEqual([
      "Install",
      "Skip this version",
      "Later",
    ])
  })

  it("counts the download, with nothing to press", () => {
    expect(
      updatePill(at({ state: "downloading", version: "0.2.0", percent: 42 }), null),
    ).toMatchObject({ label: "Downloading 42%", percent: 42, actions: [] })
  })

  it("offers Restart once ready, and names the agent that asked", () => {
    const ready = updatePill(at({ state: "ready", version: "0.2.0", asked: null }), null)
    expect(ready).toMatchObject({
      label: "Restart to update",
      detail: "Restart now, or it installs when you quit.",
      actions: ["restart", "later"],
      askedBy: null,
    })
    const asked = updatePill(
      at({ state: "ready", version: "0.2.0", asked: { by: "Claude", at: "t1" } }),
      null,
    )
    expect(asked?.detail).toBe("Claude asks you to restart now. It also installs when you quit.")
    expect(asked && actionLabel("later", asked)).toBe("Not now")
    // Asked again later: a new key, so a button put away comes back.
    const again = updatePill(
      at({ state: "ready", version: "0.2.0", asked: { by: "Claude", at: "t2" } }),
      null,
    )
    expect(again?.key).not.toBe(asked?.key)
  })

  it("says why a restart did not go ahead", () => {
    expect(
      updatePill(at({ state: "ready", version: "0.2.0", asked: null }), "Bracket is running.")
        ?.detail,
    ).toBe("Bracket is running.")
  })

  it("has nothing to press while it restarts", () => {
    expect(updatePill(at({ state: "restarting", version: "0.2.0" }), null)).toMatchObject({
      label: "Restarting…",
      mark: "spinner",
      actions: [],
    })
  })

  it("shows a failed download plainly, with Retry", () => {
    expect(
      updatePill(
        at({
          state: "failed",
          stage: "download",
          version: "0.2.0",
          error: "The server stopped answering",
          retryAt: RETRY_AT,
        }),
        null,
      ),
    ).toMatchObject({
      label: "Update failed",
      mark: "failed",
      title: "Loadpath 0.2.0 did not download.",
      // The updater's sentence, ended with a full stop.
      detail: "The server stopped answering.",
      actions: ["install", "skip", "later"],
    })
  })

  it("leaves Restarting when the install never came, and offers Restart again as Retry", () => {
    const pill = updatePill(
      at({
        state: "failed",
        stage: "install",
        version: "0.2.0",
        error: "Loadpath did not restart to install it.",
        retryAt: RETRY_AT,
      }),
      null,
    )
    expect(pill).toMatchObject({
      label: "Update failed",
      title: "Loadpath 0.2.0 did not install.",
      actions: ["restart", "later"],
    })
    expect(pill?.actions.map((a) => actionLabel(a, pill))).toEqual(["Retry", "Later"])
  })
})
