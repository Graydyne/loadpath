import {
  type Author,
  type SessionEvent,
  commandClient,
  loadpathError,
  progressOf,
} from "@loadpath/contracts"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import type { Backend } from "../src/backend.ts"
import { waitFor } from "../src/jobs.ts"
import { type ToolContext, run } from "../src/tool.ts"
import { HEADLESS } from "./harness.ts"

/*
 * A tool call follows its own job: progress notifications stop at that job's job.ended (audit #17),
 * and a command refused as Busy awaits the job's end and is sent again, instead of handing the
 * agent a Busy to poll on (audit #9).
 */

const claude: Author = { kind: "agent", name: "Claude" }
const maya: Author = { kind: "human", name: "Maya" }

const context = (send: Backend["send"]) => {
  const listeners = new Set<(e: SessionEvent) => void>()
  const progress: number[] = []
  const backend = {
    ...HEADLESS,
    send,
    snapshot: () => Promise.reject(new Error("not used")),
    subscribe: (l: (e: SessionEvent) => void) => {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
    describe: () => "test",
    close: () => Promise.resolve(),
  } satisfies Backend
  const ctx: ToolContext = {
    backend,
    client: commandClient(send, claude),
    author: claude,
    progress: async (pct) => void progress.push(pct),
    signal: new AbortController().signal,
    waitMs: 1000,
    toolFor: () => undefined,
    appCommands: [],
  }
  return { ctx, progress, emit: (e: SessionEvent) => listeners.forEach((l) => l(e)) }
}

describe("a tool call's job", () => {
  it("forwards progress only until its job ends", async () => {
    let answer: ((value: string) => void) | undefined
    const call = new Promise<string>((r) => (answer = r))
    const { ctx, progress, emit } = context(() => Promise.reject(new Error("not used")))
    const waiting = waitFor(ctx, call)
    emit({ type: "run.progress", author: claude, progress: progressOf("solving", 0.5) })
    emit({ type: "job.ended", author: claude, kind: "run", outcome: "done" })
    // The person's run, started right after: not this call's.
    emit({ type: "run.progress", author: maya, progress: progressOf("meshing", 0.5) })
    emit({ type: "run.progress", author: maya, progress: progressOf("post", 1) })
    answer?.("answer")
    expect(await waiting).toBe("answer")
    expect(progress).toEqual([49])
  })

  it("awaits job.ended after a Busy refusal and sends the command again", async () => {
    let sent = 0
    const busy = loadpathError("Busy", "A run is in progress.", "Wait for job.ended.")
    const harness = context(async () => {
      sent += 1
      if (sent === 1) {
        setTimeout(
          () => harness.emit({ type: "job.ended", author: maya, kind: "run", outcome: "done" }),
          5,
        )
        return Result.fail(busy)
      }
      return Result.succeed({ paused: false, connected: [] })
    })
    const reply = await run(harness.ctx, "agents.pause", { paused: false })
    expect(Result.isSuccess(reply)).toBe(true)
    expect(sent).toBe(2)
  })
})
