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

describe("the study types declared ahead of their builds", () => {
  it("lets a study be set to fatigue, then lists and refuses it by name", async () => {
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
    await ok(session, { cmd: "material.assign", material: "al-6061-t6" })
    await ok(session, { cmd: "study.set", analysis: { type: "fatigue" } })
    const check = await ok(session, { cmd: "study.check" })
    expect(JSON.stringify(check.value)).toContain("AnalysisNotAvailable")
    const e = await fail(session, { cmd: "study.run" })
    expect(e.code).toBe("AnalysisNotAvailable")
  })

  it("takes a minimum life on a fatigue study only, naming a static study's criteria", async () => {
    const session = newSession()
    const e = await fail(session, { cmd: "study.set", minLife: "1e6" })
    expect(e.code).toBe("InvalidCommand")
    expect(e.message).toContain("targetSafetyFactor")
    await ok(session, { cmd: "study.set", analysis: { type: "fatigue" }, minLife: "2 million" })
    expect(session.snapshot().analysis).toMatchObject({
      type: "fatigue",
      cycle: { kind: "reversed" },
      criteria: { minLife: { value: 2_000_000, text: "2 million" } },
    })
  })

  it("starts a transient thermal study at 20 °C for 600 s", async () => {
    const session = newSession()
    await ok(session, { cmd: "study.set", analysis: { type: "transientThermal" } })
    expect(session.snapshot().analysis).toMatchObject({
      type: "transientThermal",
      duration: { text: "600 s" },
      initialTemperature: { text: "20 °C" },
      criteria: { maxTemperature: null },
    })
  })
})
