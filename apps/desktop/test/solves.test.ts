import type { SessionEvent, StudySnapshot } from "@loadpath/contracts"
import { DESKTOP_IPC } from "@loadpath/contracts/desktop"
import { describe, expect, it } from "vitest"
import { followSolves, solving } from "../src/solves.ts"

/*
 * Whether a solve is going, and how it ended, come from the session main holds, never from the
 * renderer: a renderer that reloads or crashes mid-run cannot leave the window unclosable, and a
 * Run answered from fresh results cannot leave it busy.
 */

type Run = StudySnapshot["run"]

const fakeSession = (run: Run) => {
  const listeners = new Set<(e: SessionEvent) => void>()
  return {
    state: { run },
    snapshot() {
      return { run: this.state.run } as StudySnapshot
    },
    subscribe: (l: (e: SessionEvent) => void) => {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
    emit: (e: SessionEvent) => listeners.forEach((l) => l(e)),
  }
}

const busy = (kind: "run" | "sweep" | "import"): Run => ({
  state: "busy",
  kind,
  progress: null,
  startedAt: "2026-12-03T00:00:00Z",
})
const you = { kind: "human", name: "You" } as const

describe("the desktop's solve state", () => {
  it("is the session's job, whatever the renderer last said", () => {
    const session = fakeSession(busy("run"))
    expect(solving(session)).toBe(true)
    session.state.run = { state: "idle" }
    expect(solving(session)).toBe(false)
    session.state.run = busy("import")
    expect(solving(session)).toBe(false)
    session.state.run = busy("sweep")
    expect(solving(session)).toBe(true)
  })

  it("reports each run or sweep's end from job.ended, once, with its outcome", () => {
    const session = fakeSession({ state: "idle" })
    const ended: string[] = []
    followSolves(session, (ok) => ended.push(ok ? "ok" : "failed"))
    session.emit({ type: "job.ended", author: you, kind: "run", outcome: "done" })
    session.emit({ type: "job.ended", author: you, kind: "sweep", outcome: "failed" })
    session.emit({ type: "job.ended", author: you, kind: "run", outcome: "cancelled" })
    session.emit({ type: "job.ended", author: you, kind: "import", outcome: "done" })
    expect(ended).toEqual(["ok", "failed"])
  })

  it("takes no solve state from the renderer: there is no channel for it", () => {
    expect(Object.keys(DESKTOP_IPC)).not.toContain("setBusy")
    expect(Object.keys(DESKTOP_IPC)).not.toContain("runFinished")
  })
})
