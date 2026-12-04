import { describe, expect, it } from "vitest"
import { example, fail, newSession, ok } from "./helpers.ts"

/* A study type this build cannot solve: checked, refused by name, and switched back. */

describe("a frequency study in a build that solves static only", () => {
  it("is listed by study.check and refused by study.run, naming the way back", async () => {
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
    await ok(session, { cmd: "material.assign", material: "al-6061-t6" })
    await ok(session, { cmd: "study.set", analysis: { type: "modal", modes: 6 } })
    const check = await ok(session, { cmd: "study.check" })
    expect(JSON.stringify(check.value)).toContain("AnalysisNotAvailable")
    const e = await fail(session, { cmd: "study.run" })
    expect(e.code).toBe("AnalysisNotAvailable")
    expect(e.fix).toContain("static")
  })

  it("refuses a safety-factor target, naming the criteria a frequency study has", async () => {
    const session = newSession()
    await ok(session, { cmd: "study.set", analysis: { type: "modal" } })
    const e = await fail(session, { cmd: "study.set", targetSafetyFactor: 2 })
    expect(e.code).toBe("InvalidCommand")
    expect(e.message).toContain("minFrequency")
    await ok(session, { cmd: "study.set", analysis: { type: "static" } })
    await ok(session, { cmd: "study.set", targetSafetyFactor: 2 })
  })
})
