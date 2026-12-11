import { parseQuantity } from "@loadpath/contracts"
import { Result } from "effect"
import { describe, expect, it } from "vitest"
import {
  checkStudy,
  describeItem,
  durationWords,
  intentOf,
  parseStudy,
  serializeStudy,
  thermalVerdictOf,
  transientVerdictOf,
} from "../src"
import { applyAll, expectFailure, tryApply, withGeometry } from "./helpers"

const celsius = (text: string) => Result.getOrThrow(parseQuantity(text, "temperature"))

const thermalStudy = (commands: readonly unknown[]) =>
  applyAll(withGeometry(), [
    { cmd: "material.assign", material: "al-6061-t6" },
    { cmd: "study.set", analysis: { type: "thermal" } },
    ...commands,
  ])

const codes = (commands: readonly unknown[]) =>
  checkStudy(thermalStudy(commands)).map((p) => p.code)

const cooled = {
  cmd: "thermal.add",
  kind: "convection",
  target: "face.top",
  ambient: "20 °C",
  coefficient: "10 W/(m^2*K)",
}
const heated = { cmd: "thermal.add", kind: "heatPower", target: "face.bottom", value: "5 W" }

describe("thermal boundaries", () => {
  it("adds each kind as a thermal item, labelled by its kind", () => {
    const study = thermalStudy([
      cooled,
      heated,
      { cmd: "thermal.add", kind: "temperature", target: "face.bottom", value: "80 °C" },
      { cmd: "thermal.add", kind: "heatFlux", target: "face.top", value: "500 W/m^2" },
      {
        cmd: "thermal.add",
        kind: "radiation",
        target: "face.top",
        emissivity: 0.8,
        ambient: "20 °C",
      },
      { cmd: "thermal.add", kind: "heatPower", value: "2 W" },
    ])
    const items = study.items.filter((i) => i.kind === "thermal")
    expect(items.map((i) => i.id)).toEqual([
      "thermal-1",
      "thermal-2",
      "thermal-3",
      "thermal-4",
      "thermal-5",
      "thermal-6",
    ])
    const geometry = study.geometry.status === "loaded" ? study.geometry.geometry : null
    const sentences = items.map((i) => describeItem(i, geometry))
    expect(sentences[0]).toMatch(/^Convection 10 W\/\(m\^2\*K\) to 20 °C on /)
    expect(sentences[5]).toBe("Heat power 2 W in the whole part")
    // Plain words, never a face id.
    for (const s of sentences) expect(s).not.toMatch(/\bf\d+\b/)
  })

  it("survives save and open with its profile", () => {
    const study = thermalStudy([
      cooled,
      {
        ...heated,
        profile: [
          { at: "0 s", factor: 1 },
          { at: "60 s", factor: 0 },
        ],
      },
    ])
    const reopened = Result.getOrThrow(parseStudy(serializeStudy(study)))
    expect(reopened.items.filter((i) => i.kind === "thermal")).toEqual(
      study.items.filter((i) => i.kind === "thermal"),
    )
  })

  it("refuses convection from the air until its correlations are built, offering the coefficient", () => {
    const e = expectFailure(
      tryApply(thermalStudy([]), {
        cmd: "thermal.add",
        kind: "convection",
        target: "face.top",
        ambient: "20 °C",
        air: "still",
      }),
    )
    expect(e._tag).toBe("InvalidCommand")
    expect(e.fix).toContain('"coefficient"')
  })

  it("restates them in the intent, and no supports for a thermal study", () => {
    const lines = intentOf(thermalStudy([cooled, heated]))
    expect(lines.map((l) => l.topic)).toEqual(["material", "thermal", "thermal", "criteria"])
    expect(lines[1]?.sentence).toMatch(/^Cooled by convection to 20 °C/)
  })
})

describe("thermal pre-solve checks", () => {
  it("passes a part heated on one face and cooled on another", () => {
    expect(codes([cooled, heated])).toEqual([])
  })

  it("refuses a thermal study with nothing heating or cooling it", () => {
    expect(codes([])).toContain("NoThermal")
  })

  it("refuses heat with nowhere to go: no unique steady state", () => {
    const problems = checkStudy(thermalStudy([heated]))
    const noPath = problems.find((p) => p.code === "NoHeatPath")
    expect(noPath?.severity).toBe("error")
    expect(noPath?.fix).toContain('"coefficient"')
  })

  it("lets a transient heat without a way out", () => {
    const study = applyAll(thermalStudy([heated]), [
      { cmd: "study.set", analysis: { type: "transientThermal" } },
    ])
    expect(checkStudy(study).map((p) => p.code)).not.toContain("NoHeatPath")
  })

  it("names a material without conductivity and gives no invented value as a command", () => {
    const study = applyAll(withGeometry(), [
      {
        cmd: "material.assign",
        custom: { name: "Mystery", E: "70 GPa", nu: 0.3, density: "2.7 g/cm^3" },
      },
      { cmd: "study.set", analysis: { type: "thermal" } },
      cooled,
      heated,
    ])
    const problem = checkStudy(study).find((p) => p.code === "NoConductivity")
    expect(problem?.message).toBe(
      "Mystery has no thermal conductivity, which a thermal study needs.",
    )
    expect(problem?.command).toBeUndefined()
  })

  it("refuses two different fixed temperatures on one face", () => {
    expect(
      codes([
        { cmd: "thermal.add", kind: "temperature", target: "face.top", value: "80 °C" },
        { cmd: "thermal.add", kind: "temperature", target: "face.top", value: "20 °C" },
      ]),
    ).toContain("ThermalConflict")
  })

  it("warns about a heat flux in W/mm² written as W/m²", () => {
    expect(
      codes([
        cooled,
        { cmd: "thermal.add", kind: "heatFlux", target: "face.top", value: "5 W/mm^2" },
      ]),
    ).toContain("SuspiciousMagnitude")
  })
})

describe("thermal verdicts", () => {
  it("holds, fails or reports the peak", () => {
    expect(
      thermalVerdictOf({ criteria: { maxTemperature: celsius("85 °C") }, peak: 71 }).headline,
    ).toBe("Holds: the hottest point is 71 °C, under the 85 °C limit.")
    expect(
      thermalVerdictOf({ criteria: { maxTemperature: celsius("85 °C") }, peak: 93 }).headline,
    ).toBe("Fails: the hottest point is 93 °C, 8 K over the 85 °C limit.")
    const unchecked = thermalVerdictOf({ criteria: { maxTemperature: null }, peak: 71 })
    expect(unchecked).toMatchObject({ outcome: "unchecked", pass: null })
  })

  it("says when a transient first passes its limit", () => {
    const v = transientVerdictOf({
      criteria: { maxTemperature: celsius("60 °C") },
      peak: { value: 71, time: 600 },
      duration: 600,
      firstExceeds: 400,
    })
    expect(v.headline).toBe("Fails: reaches the 60 °C limit after 6 min 40 s, and 71 °C by 10 min.")
    expect(durationWords(45)).toBe("45 s")
    expect(durationWords(7500)).toBe("2 h 5 min")
  })
})
