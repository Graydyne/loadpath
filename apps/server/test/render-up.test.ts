import type { RenderResult } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { example, newSession, ok } from "./helpers.ts"

// A Y-up part (SolidWorks) stood up in the app but lay on its back in rendered pictures: the
// headless renderer was not told the study's `up`. Every results.render now draws it the same way.

const setupPicture = async (up: "+Z" | "+Y") => {
  const session = newSession()
  await ok(session, { cmd: "geometry.import", path: example("cantilever") })
  await ok(session, { cmd: "study.set", up })
  const r = (await ok(session, { cmd: "results.render", field: "setup", view: "-Y" }))
    .value as RenderResult
  return r
}

describe("results.render", () => {
  it("stands the part the way the study shows it", async () => {
    const z = await setupPicture("+Z")
    const y = await setupPicture("+Y")
    expect(z.mimeType).toBe("image/png")
    expect(y.base64).not.toBe(z.base64)
  }, 120_000)
})
