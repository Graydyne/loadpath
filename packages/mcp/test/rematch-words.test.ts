import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { connect, example, type Harness } from "./harness.ts"

/*
 * Re-importing a changed part listed "support-1: f107 f110 f106 ... -> f107 f110 f106 ...
 * (score 1)" for every item: face ids an agent cannot check against the request, and no word on
 * whether anything moved. The reply says what each item is on now, in words.
 */

let h: Harness
beforeAll(async () => {
  h = await connect()
  await h.call("geometry_import", { path: example("l-bracket") })
  await h.call("study_apply", {
    commands: [
      { cmd: "support.add", kind: "fixed", target: { names: ["hole1", "hole3"] }, name: "Bolts" },
      { cmd: "load.add", kind: "bearing", target: "hole2", value: "500 N", direction: "-Z" },
    ],
  })
})
afterAll(() => h.close())

describe("re-match after a geometry change", () => {
  it("says what each item is on now, in words, without face ids", async () => {
    const reply = await h.call("geometry_import", { path: example("l-bracket-fillet") })
    expect(reply.isError).toBe(false)
    const rematch = reply.text.slice(reply.text.indexOf("Re-matched"))
    expect(rematch).toContain("support-1 kept its faces: Fixed support on")
    expect(rematch).toContain("(hole1)")
    expect(rematch).toContain("load-1 kept its faces: Bearing load 500 N on")
    expect(rematch).not.toMatch(/\bf\d+\b/)
    expect(rematch).not.toContain("score")
  })
})
