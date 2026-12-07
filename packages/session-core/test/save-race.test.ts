import { describe, expect, it } from "@effect/vitest"
import { hasUnsavedChanges } from "@loadpath/contracts"
import { Effect } from "effect"
import { makeSession, NOTHING_PRIVATE } from "../src/index.ts"
import { memoryDisk } from "./memory.ts"

/*
 * study.save marks as saved the study it wrote, not whatever the study is once the write ends. A
 * change that lands while the file is being written (an agent's command: a save is not a job, so
 * nothing holds it back) is a change the file lacks, so the close guard must still ask and the
 * recovery copy must stay.
 */

const maya = { kind: "human", name: "Maya" } as const
const claude = { kind: "agent", name: "Claude" } as const

describe("study.save while an agent changes the study", () => {
  it.effect("never reports a change the file lacks as saved", () => {
    const disk = memoryDisk({ slowWrites: true })
    return Effect.gen(function* () {
      const session = yield* makeSession({
        workDir: "/study",
        scratchDir: "/scratch",
        sweepLimit: 25,
        allowedRoots: [],
        samplesDir: "/no-samples",
        recovery: null,
        privacy: () => NOTHING_PRIVATE,
      })
      yield* Effect.promise(() => session.execute({ cmd: "mesh.set", size: "fine" }, maya))

      // ⌘S, and an agent's command arriving while the file is being written.
      const saving = session.execute({ cmd: "study.save", path: "/study/s.loadpath.json" }, maya)
      const change = yield* Effect.promise(() =>
        session.execute({ cmd: "mesh.set", size: "coarse" }, claude),
      )
      expect(change.ok).toBe(true)
      const saved = yield* Effect.promise(() => saving)
      expect(saved.ok).toBe(true)

      const file = disk.files.get("/study/s.loadpath.json") ?? ""
      expect(file).toContain('"fine"')
      expect(file).not.toContain('"coarse"')
      expect(hasUnsavedChanges(session.snapshot())).toBe(true)

      // Undoing the agent's change brings back exactly what the file holds.
      yield* Effect.promise(() => session.execute({ cmd: "history.undo" }, maya))
      expect(hasUnsavedChanges(session.snapshot())).toBe(false)
    }).pipe(Effect.provide(disk.layer))
  })
})
