import type { Problem, StudyChecked } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { example, fail, newSession, ok } from "./helpers.ts"

/*
 * An agent can set any positive mesh size. study.check measures what that mesh would take on this
 * computer before anything is meshed, and study.run and mesh.generate refuse it the same way.
 */

const bracket = async (size: string) => {
  const session = newSession()
  for (const command of [
    { cmd: "geometry.import", path: example("l-bracket") },
    { cmd: "material.assign", material: "al-6061-t6" },
    { cmd: "support.add", kind: "fixed", target: "hole1" },
    { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
    { cmd: "mesh.set", size },
  ])
    await ok(session, command)
  return session
}

const meshProblem = async (session: ReturnType<typeof newSession>): Promise<Problem | undefined> =>
  ((await ok(session, { cmd: "study.check" })).value as StudyChecked).problems.find(
    (p) => p.code === "MeshTooLarge",
  )

describe("study.check on a mesh size far below the part's", () => {
  it("says the elements and memory it would take, and the mesh.set that fits", async () => {
    const problem = await meshProblem(await bracket("0.02 mm"))
    expect(problem).toMatchObject({ severity: "error" })
    expect(problem?.message).toMatch(/about [\d.]+ (million|billion|thousand)? ?elements/)
    expect(problem?.message).toMatch(/need about [\d.]+ GB of memory/)
    const command = problem?.command
    if (command?.cmd !== "mesh.set") throw new Error("no mesh.set fix")
    const fits = await bracket(String(command.size))
    expect(await meshProblem(fits)).toBeUndefined()
  })

  it("is not raised for the automatic size", async () => {
    expect(await meshProblem(await bracket("auto"))).toBeUndefined()
  })

  it("stops mesh.generate before Gmsh starts", async () => {
    const error = await fail(await bracket("0.02 mm"), { cmd: "mesh.generate" })
    expect(error.code).toBe("MeshTooLarge")
  })
})
