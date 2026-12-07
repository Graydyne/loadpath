import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { BRACKET_SETUP, type Harness, connect, example } from "./harness.ts"

/* study_open's copy option sends study.copy and says what the new type left out. */

let h: Harness
beforeAll(async () => {
  h = await connect()
})
afterAll(() => h.close())

describe("study_open with copy", () => {
  it("copies the study as a frequency study and lists what it dropped", async () => {
    await h.call("geometry_import", { path: example("l-bracket") })
    await h.call("study_apply", { commands: BRACKET_SETUP })
    const reply = await h.call("study_open", {
      path: "bracket-frequency.loadpath.json",
      copy: { analysis: { type: "modal" } },
    })
    expect(reply.text).toContain(
      'opened it as "bracket-frequency", a frequency study. Kept: Bolt holes.',
    )
    expect(reply.text).toMatch(/Dropped:\n {2}Force-1, .+: a frequency study does not use loads\./)
    expect(reply.text).toContain(
      "The 2 safety factor target: a frequency study does not judge by it.",
    )
    expect(reply.text).toContain("The 0.5 mm displacement limit")
  })
})
