import { describe, expect, it } from "vitest"
import type { FaceId, UserSelection } from "@loadpath/contracts"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { attachClient, exec, refresh, useSession } from "../src/state/session-store"
import { syncSelection } from "../src/state/selection-sync"
import { useUi } from "../src/state/ui-store"

/** A frame scheduler the test steps by hand. */
const frames = () => {
  const queue: (() => void)[] = []
  return {
    schedule: (run: () => void) => queue.push(run),
    next: () => {
      for (const run of queue.splice(0)) run()
    },
  }
}

describe("selection sync", () => {
  it("tells the server the picked faces and the open item, once per frame, only on change", async () => {
    attachClient(new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 }))
    await refresh()
    await exec({ cmd: "geometry.import", path: "l-bracket.step" })
    await exec({ cmd: "support.add", kind: "fixed", target: "hole1" })
    const support = useSession.getState().snapshot?.items[0]?.id
    expect(support).toBeDefined()

    const sent: UserSelection[] = []
    const frame = frames()
    const stop = syncSelection((s) => sent.push(s), frame.schedule)
    frame.next()
    expect(sent).toEqual([])

    const faces = ["f1", "f2"] as FaceId[]
    useUi.getState().setSelection(faces.slice(0, 1))
    useUi.getState().setSelection(faces)
    useUi.getState().openEditor({ kind: "fixture", target: { edit: support ?? "" } })
    useUi.getState().setSelection(faces)
    expect(sent).toEqual([])
    frame.next()
    expect(sent).toEqual([{ faces, item: support }])

    useUi.setState({})
    frame.next()
    expect(sent).toHaveLength(1)

    useUi.getState().closeEditor()
    frame.next()
    expect(sent.at(-1)).toEqual({ faces: [], item: null })

    stop()
    useUi.getState().setSelection(faces)
    frame.next()
    expect(sent).toHaveLength(2)
  })

  it("sends no item for an editor on an id the study does not have", () => {
    const sent: UserSelection[] = []
    const frame = frames()
    const stop = syncSelection((s) => sent.push(s), frame.schedule)
    useUi.getState().openEditor({ kind: "load", target: { edit: "load-99" } })
    frame.next()
    stop()
    useUi.getState().closeEditor()
    expect(sent.every((s) => s.item === null)).toBe(true)
  })
})
