import { describe, expect, it } from "vitest"
import { answer, example, fail, newSession, ok, problemsIn } from "./helpers.ts"

/*
 * How an assembly's bodies meet, through a session (assemblies spec 02): the import reply counts
 * the connections, study.check lists each one nobody confirmed with the command that confirms it,
 * and a run is refused until someone has.
 */

const plates = [
  { cmd: "geometry.import", path: example("gap-plates") },
  { cmd: "material.assign", material: "steel-a36" },
  { cmd: "support.add", kind: "fixed", target: { query: { kind: "plane", normal: "-Z" } } },
  {
    cmd: "load.add",
    kind: "force",
    target: { query: { kind: "plane", normal: "+Z", near: [50, 25, 10.1], count: 1 } },
    value: "1 kN",
    direction: "+Z",
  },
] as const

describe("connections found on import", () => {
  it("are counted in the import reply", async () => {
    const imported = await answer(newSession(), {
      cmd: "geometry.import",
      path: example("gap-plates"),
    })
    expect(imported.connections).toBe(
      '2 bodies, 1 connection found (1 to confirm): run {"cmd":"study.check"} for the list.',
    )
  })

  it("say nothing for one body", async () => {
    const imported = await answer(newSession(), {
      cmd: "geometry.import",
      path: example("cantilever"),
    })
    expect(imported).not.toHaveProperty("connections")
  })

  it("refuse the run until someone confirms the gap, and check lists the fix first", async () => {
    const session = newSession()
    for (const c of plates) await ok(session, c)
    const check = await answer(session, { cmd: "study.check" })
    const unconfirmed = check.problems.find((p) => p.code === "ConnectionUnconfirmed")
    expect(unconfirmed?.message).toBe(
      "The lower plate and the upper plate are 0.1 mm apart over 5,000 mm²: bond them across the gap?",
    )
    expect(unconfirmed?.command).toEqual({
      cmd: "contact.set",
      kind: "bonded",
      between: ["body1", "body2"],
    })
    expect(check.intent.find((l) => l.topic === "connection")?.sentence).toBe(unconfirmed?.message)
    const refused = await fail(session, { cmd: "study.run" })
    expect(problemsIn(refused).map((p) => p.code)).toContain("ConnectionUnconfirmed")
  })

  it("refuse leaving touching parts free, since this build meshes them as one", async () => {
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: example("cover-housing") })
    const error = await fail(session, {
      cmd: "contact.set",
      kind: "free",
      between: ["body3", "body1"],
    })
    expect(error.code).toBe("KindNotAvailable")
  })
})
