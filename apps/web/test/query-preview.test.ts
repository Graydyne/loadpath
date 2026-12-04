import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { previewQuery, type QueryPreview } from "../src/components/common/useQueryPreview"
import { attachClient, exec, refresh } from "../src/state/session-store"
import { previewFacesOf, useUi } from "../src/state/ui-store"

/** Run one debounced query to its answer, the way the selection box does while typing. */
async function typed(query: string): Promise<{ preview: QueryPreview; cancel: () => void }> {
  let preview: QueryPreview = { state: "pending" }
  const cancel = previewQuery(query, (p) => {
    preview = p
  })
  await vi.advanceTimersByTimeAsync(300)
  await vi.waitFor(() => expect(preview.state).not.toBe("pending"))
  return { preview, cancel }
}

beforeEach(async () => {
  attachClient(new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 }))
  await refresh()
  await exec({ cmd: "geometry.import", path: "l-bracket.step" })
  useUi.setState({ preview: [] })
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

// Typing a query that matched, then one that does not parse, left the old match highlighted.
describe("a typed query's face preview", () => {
  it("shows the faces a query matches", async () => {
    const { preview } = await typed(">Z")
    expect(preview.state).toBe("match")
    expect(previewFacesOf(useUi.getState()).length).toBeGreaterThan(0)
  })

  it("goes away when the query turns into an error", async () => {
    const first = await typed(">Z")
    expect(previewFacesOf(useUi.getState()).length).toBeGreaterThan(0)
    // The next keystroke replaces the query: the old one is cancelled, the new one answered.
    first.cancel()
    const second = await typed(">Z and (")
    expect(second.preview.state).toBe("error")
    expect(previewFacesOf(useUi.getState())).toEqual([])
  })
})
