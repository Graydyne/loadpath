import type { Author } from "@loadpath/contracts"
import type { ExecResult } from "../src/protocol/rpc"
import { describe, expect, it } from "vitest"
import { MockSessionClient } from "../src/client/mock/mock-session"

/*
 * study.cancel answers with what really happened (audit #13). A run that finished while the cancel
 * was on its way was not cancelled: the cancel says there was nothing left to cancel, the run's
 * reply carries its result, and its fresh results stay fresh.
 */

const maya: Author = { kind: "human", name: "Maya" }
const SETUP = [
  { cmd: "geometry.import", path: "l-bracket.step" },
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "support.add", kind: "fixed", target: "hole1" },
  { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
] as const

describe("a cancel that arrives as the run finishes", () => {
  it("does not claim to have cancelled a run that finished", async () => {
    const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
    for (const cmd of SETUP) expect((await c.execute(cmd, maya)).ok).toBe(true)
    // The person presses Stop the moment the run finishes: the job has not gone idle yet.
    const cancels: Promise<ExecResult>[] = []
    const events: string[] = []
    c.subscribe((e) => {
      events.push(e.type)
      if (e.type === "run.finished") cancels.push(c.execute({ cmd: "study.cancel" }, maya))
    })
    const ran = await c.execute({ cmd: "study.run" }, maya)
    expect(cancels).toHaveLength(1)
    const [cancelled] = await Promise.all(cancels)
    expect(ran.ok).toBe(true)
    expect(cancelled?.ok === false && cancelled.error.code).toBe("NothingToCancel")
    expect(events).not.toContain("run.cancelled")
    const snap = await c.snapshot()
    expect(snap.ok && snap.snapshot.results?.stale).toBe(false)
    c.close()
  })
})
