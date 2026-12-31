import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { shownButNotForPerson } from "../../../packages/contracts/test/person-text"
import type { Session } from "../src/index.ts"
import { answer, example, ok, solve, tempDir, testSession } from "./helpers.ts"

/*
 * A guard for every snapshot a person sees: problems, plain sentences and status lines name a file
 * by its name, never by an absolute path (AGENTS.md: plain words). Studies live in temp folders
 * here, so any path that leaks is a long /var/folders/… one. Paths stay in agent JSON fields.
 */

const STANDARDS = "loadpath.standards.json"

const setUp = async (session: Session, material = "al-6061-t6") => {
  await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
  await ok(session, {
    cmd: "study.apply",
    commands: [
      { cmd: "material.assign", material },
      { cmd: "support.add", kind: "fixed", target: { query: { kind: "hole", normal: "+Z" } } },
      { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
      { cmd: "mesh.set", size: "coarse" },
    ],
  })
}

/** The snapshot after study.check, so its problems are the check's. */
const checked = async (session: Session) => {
  await answer(session, { cmd: "study.check" })
  return session.snapshot()
}

describe("text a person reads never holds an absolute path or a command", () => {
  it.each([
    [
      "a field of the wrong kind",
      JSON.stringify({ name: "A", version: "1", mesh: { maxElementSize: 5 } }),
    ],
    ["a field it does not know", JSON.stringify({ name: "A", version: "1", minimumSaftey: 2 })],
    ["text that is not JSON", '{ "name": "A" "version": "1" }'],
  ])(
    "with a standards file that has %s",
    async (_what, text) => {
      const dir = tempDir("loadpath-standards-")
      writeFileSync(join(dir, STANDARDS), text)
      const session = testSession({ workDir: dir })
      await setUp(session)
      const snap = await checked(session)
      expect(snap.standards.inForce.state).toBe("error")
      expect(shownButNotForPerson(snap)).toEqual([])
      // The run's summary says the standards were not applied, in the same words.
      await solve(session)
      expect(shownButNotForPerson(session.snapshot())).toEqual([])
    },
    300_000,
  )

  it("with standards a study departs from, saved and reopened after they changed", async () => {
    const dir = tempDir("loadpath-standards-")
    const rules = {
      name: "A",
      version: "1",
      minimumSafetyFactor: { default: 2 },
      materials: { forbid: ["al-6061-t6"] },
      mesh: { maxElementSize: "1 mm" },
    }
    writeFileSync(join(dir, STANDARDS), JSON.stringify(rules))
    const file = join(dir, "bracket.loadpath.json")
    const first = testSession({ workDir: dir })
    await setUp(first)
    await ok(first, { cmd: "study.set", targetSafetyFactor: 1.2 })
    await ok(first, { cmd: "study.save", path: file })
    expect(shownButNotForPerson(await checked(first))).toEqual([])
    await solve(first)
    expect(shownButNotForPerson(first.snapshot())).toEqual([])
    await first.close()

    writeFileSync(join(dir, STANDARDS), JSON.stringify({ ...rules, version: "2" }))
    const second = testSession({ workDir: dir })
    await ok(second, { cmd: "study.open", path: file })
    expect(second.snapshot().standards.changed).not.toBeNull()
    expect(shownButNotForPerson(await checked(second))).toEqual([])
  }, 300_000)
})
