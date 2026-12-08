import { existsSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { example, fail, maya, newSession, ok, tempDir } from "./helpers.ts"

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

  // v0.1.1 reads study file v3 and fails on a type it does not know; these join the file at v4.
  it("are not saved or copied to a file an older Loadpath could not open", async () => {
    const session = newSession()
    const folder = tempDir()
    await ok(session, { cmd: "study.set", analysis: { type: "fatigue" } })
    const target = join(folder, "fatigue.loadpath.json")
    const saved = await fail(session, { cmd: "study.save", path: target }, maya)
    expect(saved.code).toBe("AnalysisNotAvailable")
    expect(saved.message).toContain("cannot save a fatigue study")
    expect(existsSync(target)).toBe(false)

    await ok(session, { cmd: "study.set", analysis: { type: "static" } })
    const copy = join(folder, "copy.loadpath.json")
    const copied = await fail(
      session,
      { cmd: "study.copy", path: copy, analysis: { type: "transientThermal" } },
      maya,
    )
    expect(copied.code).toBe("AnalysisNotAvailable")
    expect(existsSync(copy)).toBe(false)
    await ok(session, { cmd: "study.save", path: target }, maya)
    expect(existsSync(target)).toBe(true)
  })
})
