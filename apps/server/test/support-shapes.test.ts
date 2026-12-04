import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { Problem, StudyChecked } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { example, fail, newSession, ok, tempDir } from "./helpers.ts"

/*
 * A sliding support on a hole bore, from a study file written before Loadpath refused one at
 * support.add: check and run must agree, so run refuses up front with the problem check reports
 * instead of meshing first and failing in the request builder.
 */
describe("session: support face shapes", () => {
  it("refuses to run a sliding support on a hole with the same code check reports", async () => {
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
    await ok(session, { cmd: "material.assign", material: "al-6061-t6" })
    await ok(session, { cmd: "support.add", kind: "fixed", target: "face.bottom" })
    await ok(session, { cmd: "support.add", kind: "fixed", target: "hole1" })
    await ok(session, {
      cmd: "load.add",
      kind: "force",
      target: "face.top",
      value: "500 N",
      direction: "-Z",
    })
    const file = join(tempDir(), "old.loadpath.json")
    await ok(session, { cmd: "study.save", path: file })
    const saved = JSON.parse(await readFile(file, "utf8")) as {
      items: { id: string; command: { kind: string } }[]
    }
    for (const s of saved.items) if (s.id === "support-2") s.command.kind = "sliding"
    await writeFile(file, JSON.stringify(saved))

    const reopened = newSession()
    await ok(reopened, { cmd: "study.open", path: file })
    const checked = await ok(reopened, { cmd: "study.check" })
    const { problems } = checked.value as StudyChecked
    const shape = problems.find((p) => p.items?.some((id) => id === "support-2"))
    expect(shape).toMatchObject({ code: "SlidingNeedsPlane", severity: "error" })

    const error = await fail(reopened, { cmd: "study.run" })
    expect(error.code).toBe("CheckFailed")
    const refused = (error.details as { problems: Problem[] }).problems
    expect(refused.map((p) => p.code)).toContain(shape?.code)
  })
})
