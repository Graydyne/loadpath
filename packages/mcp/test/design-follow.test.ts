import { copyFileSync } from "node:fs"
import { join } from "node:path"
import { type VerdictDiff, VerdictDiffSchema } from "@loadpath/contracts"
import { rawIdsIn } from "@loadpath/text"
import { Schema } from "effect"
import { afterEach, describe, expect, it } from "vitest"
import { type Harness, connect } from "./harness.ts"

/*
 * The study keeps up with the design, at the MCP boundary: an agent (or SolidCraft) exports the
 * part again to the same path, one study_run {reimport: true} reads it, re-runs and answers how
 * the verdict changed; with autoRerun the session does it on its own when the file changes, and
 * the agent's next reply says what the run found. The part is the parametric plate with a hole,
 * 5 mm thick, then 6 mm (examples/make_parts.py, plate-with-hole--thicker).
 */

const REMATCH = join(import.meta.dirname, "..", "..", "..", "examples", "rematch")
const THIN = join(REMATCH, "plate-with-hole--same.step")
const THICK = join(REMATCH, "plate-with-hole--thicker.step")
const NO_HOLE = join(REMATCH, "plate-with-hole--hole-removed.step")

/** A 20 kN pull on a 5 mm plate with a hole: about 2.2 against a target of 2.5. */
const PLATE_SETUP = [
  { cmd: "material.assign", material: "al-6061-t6" },
  { cmd: "support.add", kind: "fixed", target: "face.-X" },
  { cmd: "load.add", kind: "force", target: "face.+X", value: "20 kN", direction: "+X" },
  { cmd: "study.set", targetSafetyFactor: 2.5 },
  { cmd: "mesh.set", size: "5 mm" },
]

let h: Harness | null = null
afterEach(async () => {
  await h?.close()
  h = null
})

/** A study on a copy of the thin plate that the test can export over, run once. */
const plateStudy = async (
  setup: readonly object[] = PLATE_SETUP,
): Promise<{ readonly h: Harness; readonly part: string }> => {
  const harness = await connect()
  const part = join(harness.workDir, "plate.step")
  copyFileSync(THIN, part)
  const imported = await harness.call("geometry_import", { path: part })
  if (imported.isError) throw new Error(imported.text)
  const applied = await harness.call("study_apply", { commands: setup })
  if (applied.isError) throw new Error(applied.text)
  const first = await harness.call("study_run")
  if (first.isError) throw new Error(first.text)
  return { h: harness, part }
}

/** Wait until `ready` holds, checking every 100 ms, for at most `ms`. */
const until = async (ready: () => boolean, ms: number): Promise<void> => {
  const end = Date.now() + ms
  while (!ready()) {
    if (Date.now() > end) throw new Error(`Still waiting after ${ms} ms.`)
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

const diffOf = (structured: unknown): VerdictDiff =>
  Schema.decodeUnknownSync(Schema.Struct({ diff: VerdictDiffSchema }))(structured).diff

describe("the study keeps up with the design", () => {
  it("re-imports a thicker plate, re-runs and answers the verdict diff in one call", async () => {
    const plate = await plateStudy()
    h = plate.h
    copyFileSync(THICK, plate.part)
    const reply = await h.call("study_run", { reimport: true, format: "json" })
    expect(reply.isError, reply.text).toBe(false)
    const diff = diffOf(reply.structured)
    expect(diff.partChanged).toBe(true)
    // Thicker: stronger and heavier, by about the 6/5 the plate grew.
    expect(diff.current.safetyFactor ?? 0).toBeGreaterThan(diff.previous.safetyFactor ?? 0)
    expect((diff.current.massKg ?? 0) / (diff.previous.massKg ?? 1)).toBeCloseTo(1.2, 1)
    expect(diff.text).toMatch(
      /^Safety factor \d\.\d\d → \d\.\d\d \(target 2\.5\): (now|still) \w+\./,
    )
    expect(diff.text).toMatch(/Mass \d+ g → \d+ g\./)
    expect(diff.text).toMatch(/Trust: /)
    expect(rawIdsIn(diff.text, { sets: [], handles: [] })).toEqual([])

    // Asked again with the file as it is, nothing is solved: the same answer and the same diff.
    const again = await h.call("study_run", { reimport: true })
    expect(again.isError, again.text).toBe(false)
    // The text names the places with the handles agents use ("(hole1)"); the JSON does not.
    const line = again.text.split("\n")[1] ?? ""
    expect(line.replace(/ \(\w+\)/g, "")).toBe(
      `Since the previous run (the part changed): ${diff.text}`,
    )
  })

  it("re-runs on its own when the file changes, and tells the agent on its next reply", async () => {
    const plate = await plateStudy()
    h = plate.h
    const following = await h.call("study_run", { autoRerun: true })
    expect(following.text).toMatch(
      /plate\.step changes on disk, the study re-imports it and runs again on its own/,
    )
    const session = h.session
    const firstRun = session.snapshot().results?.finishedAt
    copyFileSync(THICK, plate.part)
    await until(
      () =>
        session.snapshot().run.state === "idle" &&
        session.snapshot().results?.finishedAt !== firstRun,
      300_000,
    )
    expect(session.snapshot().results?.summary.diff?.partChanged).toBe(true)
    expect(session.snapshot().follow?.changed).toBeNull()
    const reply = await h.call("study_snapshot")
    expect(reply.text).toMatch(
      /The part's file plate\.step changed on disk since your last command; the study re-imports it/,
    )
    expect(reply.text).toMatch(/The study ran again: /)
    expect(reply.text).toMatch(/Since the previous run \(the part changed\): Safety factor/)
  })

  it("offers the re-import when automatic re-runs are off, and runs nothing", async () => {
    const plate = await plateStudy()
    h = plate.h
    const session = h.session
    const firstRun = session.snapshot().results?.finishedAt
    copyFileSync(THICK, plate.part)
    await until(() => (session.snapshot().follow?.changed ?? null) !== null, 30_000)
    expect(session.snapshot().follow?.changed?.file).toBe("plate.step")
    expect(session.snapshot().run.state).toBe("idle")
    expect(session.snapshot().results?.finishedAt).toBe(firstRun)
    const reply = await h.call("study_snapshot")
    expect(reply.text).toMatch(/send study_run with reimport: true to read it again/)
  })

  it("blocks the run with its fix when a support or load does not re-match, and never guesses", async () => {
    // The pull is on the hole now: a part without the hole has nowhere to put it.
    const onHole = PLATE_SETUP.map((c) =>
      c.cmd === "load.add"
        ? { cmd: "load.add", kind: "bearing", target: "hole1", value: "5 kN", direction: "+X" }
        : c,
    )
    const plate = await plateStudy(onHole)
    h = plate.h
    const firstRun = h.session.snapshot().results?.finishedAt
    copyFileSync(NO_HOLE, plate.part)
    const reply = await h.call("study_run", { reimport: true })
    expect(reply.isError, reply.text).toBe(true)
    // The existing re-match refusal: the place in words, the item by the handle agents use.
    expect(reply.text).toMatch(
      /lost its faces when the part changed: it was on the hole in the plate/,
    )
    expect(reply.text).not.toMatch(/\b[fe]\d+\b/)
    expect(h.session.snapshot().results?.finishedAt).toBe(firstRun)
  })
})
