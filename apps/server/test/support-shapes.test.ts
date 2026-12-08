import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { example, fail, newSession, ok, tempDir, valueOf, problemsIn } from "./helpers.ts"
import { Predicate } from "effect"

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
    const saved: unknown = JSON.parse(await readFile(file, "utf8"))
    const items = Predicate.isObject(saved) ? saved["items"] : undefined
    if (!Array.isArray(items)) throw new Error("the saved study has no items")
    for (const item of items)
      if (
        Predicate.isObject(item) &&
        item["id"] === "support-2" &&
        Predicate.isObject(item["command"])
      )
        item["command"]["kind"] = "sliding"
    await writeFile(file, JSON.stringify(saved))

    const reopened = newSession()
    await ok(reopened, { cmd: "study.open", path: file })
    const checked = await ok(reopened, { cmd: "study.check" })
    const { problems } = valueOf("study.check", checked)
    const shape = problems.find((p) => p.items?.some((id) => id === "support-2"))
    expect(shape).toMatchObject({ code: "SlidingNeedsPlane", severity: "error" })

    const error = await fail(reopened, { cmd: "study.run" })
    expect(error.code).toBe("CheckFailed")
    const refused = problemsIn(error)
    expect(refused.map((p) => p.code)).toContain(shape?.code)
  })
})
