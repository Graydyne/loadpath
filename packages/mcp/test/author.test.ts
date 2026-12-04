import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { type Harness, connect, example } from "./harness.ts"

// An author's name is data: "A (b): c" once cut the change out of study_apply's lines, which
// stripped "Name (kind): " back off the history sentence. The change now travels on its own.
let h: Harness
beforeAll(async () => {
  h = await connect({ agentName: "A (b): c" })
  await h.call("geometry_import", { path: example("l-bracket") })
})
afterAll(() => h.close())

describe("an author named like a byline", () => {
  it("keeps the whole change in study_apply and in history", async () => {
    const reply = await h.call("study_apply", {
      commands: [{ cmd: "material.assign", material: "al-6061-t6" }],
    })
    expect(reply.isError).toBe(false)
    expect(reply.text).toContain("as A (b): c (agent)")
    expect(reply.text).toMatch(/\[0\] Set material/)
    const newest = h.session.snapshot().history.at(-1)
    expect(newest?.change).toMatch(/^Set material/)
    expect(newest?.sentence).toBe(`A (b): c (agent): ${newest?.change}`)
  })
})
