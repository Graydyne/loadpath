import { copyFileSync, existsSync } from "node:fs"
import { join } from "node:path"
import type { Healed } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { fail, newSession, ok, tempDir } from "./helpers.ts"

/*
 * Import reports what is wrong with a STEP file; geometry.heal, which the user or agent opts in
 * to, writes a healed copy next to the study, imports it in place of the part, and says what
 * changed.
 */

const FIXTURES = join(
  import.meta.dirname,
  "..",
  "..",
  "..",
  "packages",
  "mesher-gmsh",
  "test",
  "fixtures",
)

/** A fixture copied into a fresh study folder, and a session working there. */
const studyWith = (name: string) => {
  const workDir = tempDir()
  copyFileSync(join(FIXTURES, `${name}.step`), join(workDir, `${name}.step`))
  return { session: newSession({ workDir }), workDir }
}

describe("the import report", () => {
  it("reaches the study snapshot", async () => {
    const { session } = studyWith("sliver-corner")
    await ok(session, { cmd: "geometry.import", path: "sliver-corner.step" })
    const snap = session.snapshot()
    expect(snap.geometry.status === "loaded" && snap.geometry.importReport?.counts).toEqual({
      "sliver-face": 1,
      "tiny-edge": 2,
    })
  })
})

describe("geometry.heal", () => {
  it("writes the healed part next to the study, imports it and says what changed", async () => {
    const { session, workDir } = studyWith("sliver-corner")
    await ok(session, { cmd: "geometry.import", path: "sliver-corner.step" })
    const healed = (await ok(session, { cmd: "geometry.heal", tolerance: "0.01 mm" }))
      .value as Healed

    expect(healed.path).toBe(join(workDir, "sliver-corner.healed.step"))
    expect(existsSync(healed.path)).toBe(true)
    expect(healed.faces).toBe(6)
    expect(healed.repair).toMatchObject({
      before: { "sliver-face": 1, "tiny-edge": 2 },
      after: { "sliver-face": 0, "tiny-edge": 0 },
    })
    const snap = session.snapshot()
    if (snap.geometry.status !== "loaded") throw new Error("no geometry after healing")
    expect(snap.geometry.path).toBe(healed.path)
    expect(snap.geometry.importReport?.repairs).toEqual([healed.repair])
  })

  it("needs a part", async () => {
    const error = await fail(newSession(), { cmd: "geometry.heal" })
    expect(error.code).toBe("NoGeometry")
  })
})
