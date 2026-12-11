import { describe, expect, it } from "vitest"
import { materialLibrary } from "@loadpath/contracts"
import { NEED_ROW, citationText, materialNeedsOf } from "../src/lib/material-needs"
import type { StudySnapshot } from "../src/protocol"

type Snap = Pick<StudySnapshot, "analysis" | "items">

const item = (kind: "thermal" | "load", type: string): Snap["items"][number] =>
  ({ kind, type, suppressed: false }) as Snap["items"][number]

const of = (analysis: Snap["analysis"], items: Snap["items"] = []): Snap => ({ analysis, items })

const NONE = { maxTemperature: null } as const

describe("the material panel's thermal rows", () => {
  it("shows none in a static study, and expansion once a temperature load is added", () => {
    const stat = of({
      type: "static",
      criteria: { targetSafetyFactor: null, maxDisplacement: null },
    })
    expect(materialNeedsOf(stat)).toEqual([])
    expect(materialNeedsOf({ ...stat, items: [item("load", "temperature")] })).toEqual([
      "expansion",
    ])
  })

  it("shows conductivity for a thermal study, and specific heat too for a transient one", () => {
    expect(materialNeedsOf(of({ type: "thermal", criteria: NONE }))).toEqual(["conductivity"])
    const transient = of({
      type: "transientThermal",
      duration: { value: 600, text: "600 s" },
      initialTemperature: { value: 20, text: "20 °C" },
      criteria: NONE,
    } as Snap["analysis"])
    expect(materialNeedsOf(transient)).toEqual(["conductivity", "specificHeat"])
  })

  it("prints a library value in its unit, with where it comes from", () => {
    const al = materialLibrary["al-6061-t6"]
    expect(NEED_ROW.conductivity.of(al)).toMatch(/W\/\(m·K\)$/)
    expect(citationText(al, "thermalConductivity").length).toBeGreaterThan(5)
  })
})
