import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { example, fail, maya, newSession, ok, tempDir } from "./helpers.ts"

/* A study type this build cannot solve: checked, refused by name, and switched back. */

describe("a fatigue study in a build that does not solve fatigue yet", () => {
  it("is listed by study.check and refused by study.run, naming the way back", async () => {
    const session = newSession()
    await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
    await ok(session, { cmd: "material.assign", material: "al-6061-t6" })
    await ok(session, { cmd: "study.set", analysis: { type: "fatigue" } })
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

  // v0.1.1 reads study file v3 and fails on a type it does not know; these join the file at v4,
  // which v0.1.1 refuses as a newer version with a fix ("Update Loadpath").
  it("are saved and copied in study file v4, the version that has them", async () => {
    const session = newSession()
    const folder = tempDir()
    await ok(session, { cmd: "study.set", analysis: { type: "fatigue" } })
    const target = join(folder, "fatigue.loadpath.json")
    await ok(session, { cmd: "study.save", path: target }, maya)
    expect(readFileSync(target, "utf8")).toContain('"version": 4')

    const copy = join(folder, "copy.loadpath.json")
    await ok(
      session,
      { cmd: "study.copy", path: copy, analysis: { type: "transientThermal" } },
      maya,
    )
    expect(readFileSync(copy, "utf8")).toContain('"type": "transientThermal"')
  })
})
