import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import type { SessionEvent } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { EXAMPLES, maya, ok, tempDir, testSession } from "./helpers.ts"

/*
 * The study follows its part's file (session-core follow.ts) on the real file system: a write in
 * progress is never read as the part, and whether re-runs are automatic, with the runs the verdict
 * diff compares, stays with the study when it is saved and opened again.
 */

const THIN = join(EXAMPLES, "rematch", "plate-with-hole--same.step")
const THICK = join(EXAMPLES, "rematch", "plate-with-hole--thicker.step")

const SETUP = [
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "support.add", kind: "fixed", target: "face.-X" },
  { cmd: "load.add", kind: "force", target: "face.+X", value: "20 kN", direction: "+X" },
  { cmd: "mesh.set", size: "5 mm" },
]

const SETTLE_MS = 50

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

const until = async (ready: () => boolean, ms: number): Promise<void> => {
  const end = Date.now() + ms
  while (!ready()) {
    if (Date.now() > end) throw new Error(`Still waiting after ${ms} ms.`)
    await sleep(25)
  }
}

const plate = async (dir: string) => {
  const part = join(dir, "plate.step")
  copyFileSync(THIN, part)
  const session = testSession({ workDir: dir, followSettleMs: SETTLE_MS })
  const events: SessionEvent[] = []
  session.subscribe((e) => events.push(e))
  await ok(session, { cmd: "geometry.import", path: part })
  await ok(session, { cmd: "study.apply", commands: SETUP })
  return { session, part, events }
}

describe("following the part's file", () => {
  it("waits for a write to finish before it reads the part, and says so once", async () => {
    const { session, part, events } = await plate(tempDir())
    await until(() => session.snapshot().follow?.watching === "plate.step", 5_000)
    const thick = readFileSync(THICK)
    // A CAD tool part-way through writing: half the file, then nothing for many settle times.
    writeFileSync(part, thick.subarray(0, Math.floor(thick.byteLength / 2)))
    await sleep(SETTLE_MS * 10)
    expect(session.snapshot().follow?.changed).toBeNull()
    expect(events.filter((e) => e.type === "part.changed")).toEqual([])

    writeFileSync(part, thick)
    await until(() => (session.snapshot().follow?.changed ?? null) !== null, 5_000)
    await sleep(SETTLE_MS * 6)
    expect(events.filter((e) => e.type === "part.changed")).toEqual([
      { type: "part.changed", file: "plate.step", autoRerun: false },
    ])
    // Nothing runs until asked.
    expect(session.snapshot().run.state).toBe("idle")
  })

  it("forgets a change when the file is put back as the study has it", async () => {
    const { session, part } = await plate(tempDir())
    await until(() => session.snapshot().follow?.watching === "plate.step", 5_000)
    copyFileSync(THICK, part)
    await until(() => (session.snapshot().follow?.changed ?? null) !== null, 5_000)
    copyFileSync(THIN, part)
    await until(() => session.snapshot().follow?.changed === null, 5_000)
  })

  it("opens a study whose part changed while it was closed without the old run, and says so", async () => {
    const dir = tempDir()
    const { session, part } = await plate(dir)
    const study = join(dir, "plate.loadpath.json")
    await ok(session, { cmd: "study.run" })
    await ok(session, { cmd: "study.save", path: study })
    copyFileSync(THICK, part)

    const reopened = testSession({ workDir: dir, followSettleMs: SETTLE_MS })
    await ok(reopened, { cmd: "study.open", path: study })
    expect(reopened.snapshot().results).toBeNull()
    expect(reopened.snapshot().resultsNote).toMatch(/another version of its part/)
    // The run that follows says how the verdict changed with the part.
    await ok(reopened, { cmd: "study.run" })
    expect(reopened.snapshot().results?.summary.diff?.partChanged).toBe(true)
  })

  it("keeps automatic re-runs and the run log with the study, so the diff survives a reopen", async () => {
    const dir = tempDir()
    const { session, part } = await plate(dir)
    const study = join(dir, "plate.loadpath.json")
    await ok(session, { cmd: "study.save", path: study })
    await ok(session, { cmd: "study.run" })
    await ok(session, { cmd: "study.follow", autoRerun: true })
    copyFileSync(THICK, part)
    await ok(session, { cmd: "study.run", reimport: true })
    await ok(session, { cmd: "study.save" })
    const diff = session.snapshot().results?.summary.diff
    expect(diff?.partChanged).toBe(true)
    expect(existsSync(join(dir, "plate.loadpath.results", "follow.json"))).toBe(true)

    const reopened = testSession({ workDir: dir, followSettleMs: SETTLE_MS })
    await ok(reopened, { cmd: "study.open", path: study })
    const snap = reopened.snapshot()
    expect(snap.follow).toMatchObject({ autoRerun: true, by: maya, changed: null })
    expect(snap.results?.summary.diff?.text).toBe(diff?.text)
  })
})
