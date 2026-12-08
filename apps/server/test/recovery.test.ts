import { readdirSync, statSync, utimesSync } from "node:fs"
import { join } from "node:path"
import { hasUnsavedChanges } from "@loadpath/contracts"
import { type Study, emptyStudy } from "@loadpath/study"
import { describe, expect, it } from "vitest"
import { decideRecoveryWrite } from "@loadpath/session-core"

import { example, manualClock, ok, tempDir, testSession } from "./helpers.ts"

/*
 * Recovery copies of unsaved changes: written after a change, offered on the next launch on the
 * same study folder, deleted after a save or a discard, and never used to replace a part with no
 * part.
 */

const DEBOUNCE_MS = 1000

/**
 * Two launches on one study folder share a recovery folder, as the app's userData does, and one
 * manual clock: copies are written and stamped only when a test moves it.
 */
const launches = () => {
  const workDir = tempDir("loadpath-recovery-study-")
  const recoveryDir = tempDir("loadpath-recovery-")
  const time = manualClock(Date.now())
  return {
    workDir,
    recoveryDir,
    time,
    launch: () =>
      testSession({
        workDir,
        recoveryDir,
        recoveryDebounceMs: DEBOUNCE_MS,
        recoveryClock: time.clock,
      }),
    copies: () => readdirSync(recoveryDir).toSorted(),
  }
}

describe("recovery copies", () => {
  it("are not written once the session has closed, though a change was waiting to be", async () => {
    // A late write would make the recovery folder again after the host (or a test) removed it.
    const { launch, copies, time } = launches()
    const session = launch()
    await ok(session, { cmd: "mesh.set", size: "fine" })
    await session.close()
    await time.advance(DEBOUNCE_MS)
    expect(copies()).toEqual([])
  })

  it("are written after a change, offered next launch, and restore with unsaved changes", async () => {
    const { launch, copies } = launches()
    const first = launch()
    await ok(first, { cmd: "mesh.set", size: "fine" })
    await first.recovery.flush()
    expect(copies()).toHaveLength(2)

    const second = launch()
    const offer = await second.recovery.offer()
    expect(offer).toMatchObject({ file: null })
    expect(Number.isNaN(Date.parse(offer?.savedAt ?? ""))).toBe(false)

    const restored = await second.recovery.restore()
    expect(restored.ok).toBe(true)
    expect(second.snapshot().mesh.size).toBe("fine")
    expect(hasUnsavedChanges(second.snapshot())).toBe(true)
    // The restored copy is gone; the second launch keeps its own while unsaved.
    expect(await launch().recovery.offer()).toBeNull()
  })

  it("debounce on their own, without a flush", async () => {
    const { launch, copies, time } = launches()
    const session = launch()
    await ok(session, { cmd: "mesh.set", size: "fine" })
    await time.advance(DEBOUNCE_MS - 1)
    expect(copies()).toEqual([])
    // Another change starts the wait again.
    await ok(session, { cmd: "mesh.set", size: "coarse" })
    await time.advance(DEBOUNCE_MS - 1)
    expect(copies()).toEqual([])
    await time.advance(1)
    expect(copies()).toHaveLength(2)
  })

  it("are deleted after a successful save, and when undo returns to the saved study", async () => {
    const { workDir, launch, copies } = launches()
    const session = launch()
    await ok(session, { cmd: "mesh.set", size: "fine" })
    await session.recovery.flush()
    await ok(session, { cmd: "study.save", path: join(workDir, "a.loadpath.json") })
    await session.recovery.flush()
    expect(copies()).toEqual([])

    await ok(session, { cmd: "mesh.set", size: "coarse" })
    await session.recovery.flush()
    expect(copies()).toHaveLength(2)
    await ok(session, { cmd: "history.undo" })
    await session.recovery.flush()
    expect(copies()).toEqual([])
  })

  it("are deleted by an explicit discard, of earlier launches or of this one", async () => {
    const { launch, copies } = launches()
    const first = launch()
    await ok(first, { cmd: "mesh.set", size: "fine" })
    await first.recovery.flush()

    const second = launch()
    await second.recovery.discard("offered")
    expect(copies()).toEqual([])
    expect(await second.recovery.offer()).toBeNull()

    await ok(second, { cmd: "mesh.set", size: "coarse" })
    await second.recovery.flush()
    expect(copies()).toHaveLength(2)
    // Don't Save: the copy goes, and a flush before exit does not write it back.
    await second.recovery.discard("own")
    await second.recovery.flush()
    expect(copies()).toEqual([])
  })

  it("are not offered when the study file was saved after them", async () => {
    const { workDir, launch, time } = launches()
    const file = join(workDir, "a.loadpath.json")
    const first = launch()
    await ok(first, { cmd: "study.save", path: file })
    // The copy is stamped a second after the file was written, whatever the disk's resolution.
    const saved = statSync(file).mtimeMs
    time.set(saved + 1000)
    await ok(first, { cmd: "mesh.set", size: "fine" })
    await first.recovery.flush()
    expect(await launch().recovery.offer()).toMatchObject({ file })

    const later = new Date(saved + 60_000)
    utimesSync(file, later, later)
    expect(await launch().recovery.offer()).toBeNull()
  })

  it("never replace a study that has a part with one that has none", async () => {
    const { launch } = launches()
    const first = launch()
    await ok(first, { cmd: "mesh.set", size: "fine" })
    await first.recovery.flush()

    const second = launch()
    await ok(second, { cmd: "geometry.import", path: example("l-bracket") })
    const restored = await second.recovery.restore()
    expect(restored).toMatchObject({ ok: false, error: { code: "RecoveryRefused" } })
    expect(second.snapshot().geometry.status).toBe("loaded")
    // The copy is still there for the user to decide on.
    expect(await second.recovery.offer()).not.toBeNull()
  }, 60_000)
})

describe("decideRecoveryWrite (the wipe guard)", () => {
  const withPart: Study = {
    ...emptyStudy,
    geometry: {
      status: "detached",
      source: { kind: "step", path: "a.step", sha256: "x", up: "+Z" },
    },
  }

  it("refuses to replace a copy that has a part with one that has none", () => {
    expect(
      decideRecoveryWrite({
        unsaved: true,
        loading: false,
        written: withPart,
        present: emptyStudy,
      }),
    ).toBe("blocked-empty")
  })

  it("deletes when saved, waits while a study opens, and writes otherwise", () => {
    const base = { written: null, present: withPart }
    expect(decideRecoveryWrite({ ...base, unsaved: false, loading: false })).toBe("delete")
    expect(decideRecoveryWrite({ ...base, unsaved: true, loading: true })).toBe("skip-loading")
    expect(decideRecoveryWrite({ ...base, unsaved: true, loading: false })).toBe("write")
    expect(
      decideRecoveryWrite({ unsaved: true, loading: false, written: withPart, present: withPart }),
    ).toBe("unchanged")
  })
})
