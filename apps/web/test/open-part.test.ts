import { describe, expect, it, vi } from "vitest"
import { errorReply, loadpathError } from "@loadpath/contracts"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { importPath } from "../src/lib/open-part"
import { attachClient } from "../src/state/session-store"

const toastError = vi.hoisted(() => vi.fn())
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: toastError }) }))

// The "Where is the part?" dialog is modal: a toast would land behind its scrim. A refused path
// comes back to the dialog, which shows it under the field.
describe("importPath", () => {
  it("returns the server's refusal instead of toasting it", async () => {
    const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
    vi.spyOn(c, "execute").mockResolvedValue({
      ok: false,
      error: errorReply(
        loadpathError("FileNotFound", "No file at parts/bracket.step.", "Check the path."),
      ),
    })
    attachClient(c)
    const res = await importPath("parts/bracket.step")
    expect(res.ok ? null : res.error.message).toBe("No file at parts/bracket.step.")
    expect(toastError).not.toHaveBeenCalled()
  })
})
