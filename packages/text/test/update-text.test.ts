import type { UpdateView } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { formatUpdate } from "../src/update.ts"

const at = (update: UpdateView["update"]): string => formatUpdate({ running: "0.1.0", update })

describe("the app's update for agents", () => {
  it("says an available version waits for the user, not that it downloads by itself", () => {
    expect(at({ state: "available", version: "0.2.0" })).toBe(
      "Loadpath 0.2.0 is available (running 0.1.0). The user installs it from the title bar.",
    )
  })

  it("tells a failed check from a failed download", () => {
    const retryAt = "2026-12-07T11:00:00.000Z"
    expect(at({ state: "failed", stage: "check", error: "offline", retryAt })).toBe(
      "Loadpath 0.1.0; the last update check failed (offline). It tries again by itself.",
    )
    expect(
      at({ state: "failed", stage: "download", version: "0.2.0", error: "offline", retryAt }),
    ).toBe(
      "Loadpath 0.1.0; downloading 0.2.0 failed (offline). The user can retry from the title bar.",
    )
  })
})
