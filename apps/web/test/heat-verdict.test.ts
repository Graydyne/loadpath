import { describe, expect, it } from "vitest"
import { thermalFixture, thermalStressFixture, transientFixture } from "../src/gallery/fixtures"
import { verdictView } from "../src/lib/verdict"

const words = (h: { readonly [k: string]: unknown }): string =>
  Object.values(h)
    .filter((v): v is string => typeof v === "string")
    .join(" ")

describe("a heat study's verdict card", () => {
  it("leads a thermal run with the hottest point and the heat in, the budget one click away", () => {
    const v = verdictView(thermalFixture())
    expect(v.brief).toEqual(["Hottest 84.2 °C.", "12 W in."])
    expect(v.heat?.rows.map((r) => [r.name, r.heat])).toEqual([
      ["Heat Power-1", "12 W"],
      ["Convection-2", "−12 W"],
    ])
    expect(v.history).toBeNull()
  })

  it("names a transient run's failure as temperature, with the peak and when it first passed", () => {
    const v = verdictView(transientFixture())
    expect(words(v.title)).toContain("temperature")
    expect(v.brief).toEqual([
      "Peaks at 71.9 °C after 10 min.",
      "First over the limit at 6 min 40 s.",
    ])
    expect(v.history?.points.length).toBe(21)
  })

  it("adds the temperature range to thermal stress's own numbers", () => {
    const v = verdictView(thermalStressFixture())
    expect(v.brief.at(-1)).toBe("Temperatures 21.3 to 84.2 °C.")
    expect(v.heat).not.toBeNull()
  })
})
