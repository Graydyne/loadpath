import { describe, expect, it } from "@effect/vitest"
import { Effect } from "effect"
import { NOTHING_PRIVATE, type RecoveryClock, makeSession } from "../src/index.ts"
import { memoryDisk } from "./memory.ts"

/*
 * A session that has ended answers no command and writes nothing: a project moved to the Trash
 * after its tab closed stays in the Trash.
 */

const maya = { kind: "human", name: "Maya" } as const
const FILE = "/study/bracket.loadpath.json"

/** A clock whose timers fire only when the test says so. */
const manualClock = () => {
  const due = new Set<() => void>()
  const clock: RecoveryClock = {
    now: () => 0,
    after: (_ms, fire) => {
      due.add(fire)
      return () => due.delete(fire)
    },
  }
  const fireAll = () => {
    const now = [...due]
    due.clear()
    for (const fire of now) fire()
  }
  return { clock, fireAll }
}

const autosaved = (disk: ReturnType<typeof memoryDisk>, clock: RecoveryClock) =>
  makeSession({
    workDir: "/study",
    scratchDir: "/scratch",
    sweepLimit: 25,
    allowedRoots: [],
    samplesDir: "/no-samples",
    recovery: null,
    privacy: () => NOTHING_PRIVATE,
    autosave: { folder: () => "/study", debounceMs: 200, clock },
  }).pipe(Effect.provide(disk.layer))

describe("a session that has ended", () => {
  it.effect("refuses every command in plain words, and writes no trashed project back", () => {
    const disk = memoryDisk()
    const { clock, fireAll } = manualClock()
    return Effect.gen(function* () {
      const session = yield* autosaved(disk, clock)
      yield* Effect.promise(() => session.execute({ cmd: "study.set", name: "Bracket" }, maya))
      yield* Effect.promise(() => session.execute({ cmd: "study.save", path: FILE }, maya))
      expect(disk.files.has(FILE)).toBe(true)

      yield* Effect.promise(() => session.end())
      expect(session.life()).toBe("ended")
      // The project goes to the Trash once its tab has closed.
      disk.files.delete(FILE)

      const late = yield* Effect.promise(() =>
        session.execute({ cmd: "study.set", name: "Late" }, maya),
      )
      expect(late.ok).toBe(false)
      if (!late.ok) {
        expect(late.error.code).toBe("SessionEnded")
        expect(late.error.message).toMatch(/closed/)
      }
      fireAll()
      yield* Effect.promise(() => new Promise((r) => setTimeout(r, 0)))
      expect(disk.files.has(FILE)).toBe(false)
      // Ending twice is ending once.
      yield* Effect.promise(() => session.end())
    })
  })

  it.effect("writes its last change on the way out, unless its file is gone", () => {
    const disk = memoryDisk()
    const { clock, fireAll } = manualClock()
    return Effect.gen(function* () {
      const first = yield* autosaved(disk, clock)
      yield* Effect.promise(() => first.execute({ cmd: "study.set", name: "Bracket" }, maya))
      yield* Effect.promise(() => first.execute({ cmd: "study.save", path: FILE }, maya))
      const parked = yield* Effect.promise(() => first.park("/closed/bracket.loadpath.json"))
      if (parked._tag !== "Success") throw new Error(parked.failure.message)
      yield* Effect.promise(() => first.end())

      /** A session holding the study with a change its file lacks, made outside any command. */
      const changed = Effect.gen(function* () {
        const session = yield* autosaved(disk, clock)
        const reply = yield* Effect.promise(() =>
          session.unpark({ ...parked.success, unsaved: true }, maya),
        )
        expect(reply.ok).toBe(true)
        disk.files.set(FILE, "{}")
        return session
      })

      const kept = yield* changed
      yield* Effect.promise(() => kept.end())
      expect(disk.files.get(FILE)).toContain("Bracket")

      const trashed = yield* changed
      disk.files.delete(FILE)
      yield* Effect.promise(() => trashed.end())
      fireAll()
      yield* Effect.promise(() => new Promise((r) => setTimeout(r, 0)))
      expect(disk.files.has(FILE)).toBe(false)
    })
  })
})
