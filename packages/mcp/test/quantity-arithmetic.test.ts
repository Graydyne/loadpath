import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { type Harness, connect, example } from "./harness.ts"

/*
 * An agent writes a quantity as people do in the app's fields: "1200 N / 4" over four bolts. The
 * session parses it with the same contracts grammar and keeps the result, so the history reads
 * "300 N"; a sum that cannot be worked out is refused in plain words.
 */

let h: Harness
beforeAll(async () => {
  h = await connect()
  await h.call("geometry_import", { path: example("l-bracket") })
})
afterAll(() => h.close())

describe("arithmetic in a quantity", () => {
  it("is worked out, and the study keeps the result", async () => {
    const reply = await h.call("study_apply", {
      commands: [
        { cmd: "load.add", kind: "force", target: "hole3", value: "1200 N / 4", direction: "-Z" },
      ],
    })
    expect(reply.isError).toBe(false)
    const load = h.session.snapshot().items.at(-1)
    expect(load?.command).toMatchObject({ value: "300 N" })
    expect(h.session.snapshot().history.at(-1)?.change).toContain("300 N")
  })

  it("refuses a term of the wrong quantity, naming it", async () => {
    const reply = await h.call("study_apply", {
      commands: [
        { cmd: "load.add", kind: "force", target: "hole3", value: "2 kN + 3 mm", direction: "-Z" },
      ],
    })
    expect(reply.isError).toBe(true)
    expect(reply.text).toContain('"3 mm" in "2 kN + 3 mm" is a length')
  })
})
