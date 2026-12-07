import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { FACE_ID, claude, example, fail, maya, newSession, ok, tempDir } from "./helpers.ts"

/*
 * study.copy: the setup into a new study file, opened in place of the original; another type
 * keeps what that type accepts and says, in words, what it left out.
 */

interface Copied {
  readonly path: string
  readonly name: string
  readonly analysis: string
  readonly kept: readonly string[]
  readonly dropped: readonly string[]
}

const bracketStudy = async () => {
  const workDir = tempDir("loadpath-copy-")
  const session = newSession({ workDir })
  await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
  await ok(session, {
    cmd: "study.apply",
    commands: [
      { cmd: "material.assign", material: "al-6061-t6" },
      { cmd: "support.add", kind: "fixed", target: "hole1" },
      // An unnamed face, so its words come from the place namer, never its id.
      { cmd: "load.add", kind: "pressure", target: { faces: ["f1"] }, value: "1 MPa" },
      { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
      { cmd: "study.set", targetSafetyFactor: 2 },
    ],
  })
  await ok(session, { cmd: "study.save", path: "bracket.loadpath.json" })
  return { session, workDir }
}

describe("study.copy", () => {
  it("keeps everything when the type stays, and opens the copy", async () => {
    const { session, workDir } = await bracketStudy()
    const copied = (await ok(session, { cmd: "study.copy", path: "bracket-v2.loadpath.json" }))
      .value as Copied
    expect(copied.path).toBe(join(workDir, "bracket-v2.loadpath.json"))
    expect(copied.name).toBe("bracket-v2")
    expect(copied.analysis).toBe("static")
    expect(copied.kept).toEqual(["Fixed-1", "Pressure-1", "Force-2"])
    expect(copied.dropped).toEqual([])
    expect(existsSync(copied.path)).toBe(true)

    const snap = session.snapshot()
    expect(snap.file).toBe(copied.path)
    expect(snap.items.map((i) => i.id)).toEqual(["support-1", "load-1", "load-2"])
    expect(snap.history.at(-1)?.sentence).toContain("Copied from bracket.loadpath.json")
    // The original is left as it was.
    const original = JSON.parse(readFileSync(join(workDir, "bracket.loadpath.json"), "utf8"))
    expect(original.items).toHaveLength(3)
  })

  it("as a frequency study drops the loads and the safety-factor target, in words", async () => {
    const { session, workDir } = await bracketStudy()
    const copied = (
      await ok(
        session,
        {
          cmd: "study.copy",
          path: "bracket-frequency.loadpath.json",
          name: "Bracket frequency",
          analysis: { type: "modal" },
        },
        claude,
      )
    ).value as Copied
    expect(copied.analysis).toBe("modal")
    expect(copied.name).toBe("Bracket frequency")
    expect(copied.kept).toEqual(["Fixed-1"])
    expect(copied.dropped).toHaveLength(3)
    expect(copied.dropped[0]).toMatch(/^Pressure-1, .+: a frequency study does not use loads\.$/)
    expect(copied.dropped[1]).toMatch(/^Force-2, .+: a frequency study does not use loads\.$/)
    expect(copied.dropped[2]).toBe(
      "The 2 safety factor target: a frequency study does not judge by it.",
    )
    for (const line of copied.dropped) expect(line).not.toMatch(FACE_ID)

    const file = JSON.parse(readFileSync(join(workDir, "bracket-frequency.loadpath.json"), "utf8"))
    expect(file.analysis.type).toBe("modal")
    expect(file.items).toHaveLength(1)
    expect(session.snapshot().name).toBe("Bracket frequency")
  })

  it("refuses an agent's copy outside the study folder, and a copy over the open file", async () => {
    const { session } = await bracketStudy()
    const outside = join(tempDir("loadpath-elsewhere-"), "copy.loadpath.json")
    const refused = await fail(session, { cmd: "study.copy", path: outside }, claude)
    expect(refused.code).toBe("PathOutsideStudy")
    expect(existsSync(outside)).toBe(false)
    const over = await fail(session, { cmd: "study.copy", path: "bracket.loadpath.json" }, maya)
    expect(over.code).toBe("InvalidCommand")
  })
})
