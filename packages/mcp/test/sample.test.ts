import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { type Harness, connect } from "./harness.ts"

/* An agent opens a sample through geometry_import, as the app's "open the sample" does. */

let h: Harness
beforeAll(async () => {
  h = await connect()
})
afterAll(() => h.close())

describe("geometry_import with sample", () => {
  it("copies the sample into the study folder and opens it", async () => {
    const reply = await h.call("geometry_import", { sample: "l-bracket" })
    expect(reply.isError).toBe(false)
    expect(reply.text).toContain(
      `Opened the sample l-bracket: copied ${join(h.workDir, "l-bracket.step")}.`,
    )
    expect(h.session.snapshot().geometry.status).toBe("loaded")
  })

  it("names the samples there are when asked for another", async () => {
    const reply = await h.call("geometry_import", { sample: "gearbox" })
    expect(reply.isError).toBe(true)
    expect(reply.text).toContain("l-bracket")
  })
})
