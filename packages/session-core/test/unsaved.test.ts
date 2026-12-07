import { describe, expect, it } from "@effect/vitest"
import { hasUnsavedChanges } from "@loadpath/contracts"
import { Effect } from "effect"
import { type Session, makeSession, NOTHING_PRIVATE } from "../src/index.ts"
import { memoryDisk } from "./memory.ts"

/*
 * Whether the study has changes its file does not hold. Undoing back to the saved study counts as
 * saved again, because the study is then exactly what the file holds.
 */

const maya = { kind: "human", name: "Maya" } as const

const newSession = makeSession({
  workDir: "/study",
  scratchDir: "/scratch",
  sweepLimit: 25,
  allowedRoots: [],
  samplesDir: "/no-samples",
  recovery: null,
  privacy: () => NOTHING_PRIVATE,
})

const run = (session: Session, command: unknown) =>
  Effect.promise(async () => {
    const reply = await session.execute(command, maya)
    if (!reply.ok) throw new Error(`${JSON.stringify(command)}: ${reply.error.message}`)
    return reply
  })

describe("unsaved changes", () => {
  it.effect("follow edit, save, edit and undo back to the saved study", () =>
    Effect.gen(function* () {
      const session = yield* newSession
      const unsaved = () => hasUnsavedChanges(session.snapshot())
      expect(unsaved()).toBe(false)

      yield* run(session, { cmd: "mesh.set", size: "fine" })
      expect(unsaved()).toBe(true)

      yield* run(session, { cmd: "study.save", path: "bracket.loadpath.json" })
      expect(unsaved()).toBe(false)

      yield* run(session, { cmd: "mesh.set", size: "coarse" })
      expect(unsaved()).toBe(true)

      yield* run(session, { cmd: "history.undo" })
      expect(unsaved()).toBe(false)

      yield* run(session, { cmd: "history.redo" })
      expect(unsaved()).toBe(true)

      // Undoing past the save is a change the file does not hold either.
      yield* run(session, { cmd: "history.undo", steps: 2 })
      expect(unsaved()).toBe(true)
    }).pipe(Effect.provide(memoryDisk().layer)),
  )

  it.effect("are none right after opening a study", () =>
    Effect.gen(function* () {
      const session = yield* newSession
      yield* run(session, { cmd: "mesh.set", size: "fine" })
      yield* run(session, { cmd: "study.save", path: "a.loadpath.json" })
      yield* run(session, { cmd: "mesh.set", size: "coarse" })
      yield* run(session, { cmd: "study.open", path: "a.loadpath.json" })
      expect(hasUnsavedChanges(session.snapshot())).toBe(false)
      expect(session.snapshot().mesh.size).toBe("fine")
    }).pipe(Effect.provide(memoryDisk().layer)),
  )
})
