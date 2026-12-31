import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { type Harness, connect, example } from "./harness.ts"

/*
 * face.top is the outermost face, not the main one. The geometry text an agent picks faces from
 * says so where a larger face points the same way, and adds nothing where none does.
 */

let h: Harness
beforeAll(async () => {
  h = await connect()
})
afterAll(() => h.close())

const outermost = (text: string) =>
  text.split("\n").find((l) => l.startsWith("Outermost planar faces: ")) ?? ""
const CLAUSE = "larger one the same way: "

describe("the outermost faces in the geometry text", () => {
  it("point out the hook's arm beside face.top, on import and in the snapshot", async () => {
    const imported = await h.call("geometry_import", { path: example("hook") })
    const snapshot = await h.call("study_snapshot")
    for (const line of [outermost(imported.text), outermost(snapshot.text)])
      expect(line).toContain(`face.top (150 mm² at (15, 2.5, 60); ${CLAUSE}720 mm² at (15, 20, 6))`)
  })

  it("say nothing more on a part whose outermost faces are its largest", async () => {
    const line = outermost((await h.call("geometry_import", { path: example("cantilever") })).text)
    expect(line).toContain("face.top")
    expect(line).not.toContain(CLAUSE)
  })
})
