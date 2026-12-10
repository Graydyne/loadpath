import { describe, expect, it } from "vitest"
import {
  calloutLine,
  plotCallouts,
  probeCallout,
  singularCallouts,
  type ProbeAnchor,
} from "../src/lib/probe"
import { plotModel } from "@loadpath/viewport"
import type { PlotField } from "../src/lib/plot"

// A probe used to store the value under the cursor at click time. Switching the plot left the
// old number on screen (MPa captioned as displacement), and the label stayed on the undeformed
// shape. A probe is now a place on the mesh; its value and position are read on every render.

const positions = new Float32Array([0, 0, 0, 10, 0, 0, 0, 10, 0])
const displacement = new Float32Array([0, 0, 0, 0, 0, -1, 0, 0, -2])

/** A plot on the three-vertex mesh above: "MPa" stress, "mm" displacement, "" factor of safety. */
const field = (unit: string, values: number[], trusted = [1, 1, 1]): PlotField => {
  const v = Float32Array.from(values)
  const plot = unit === "" ? "safetyFactor" : unit === "mm" ? "displacement" : "vonMises"
  const common = {
    values: v,
    positions,
    yieldStrength: null,
    targetSafetyFactor: null,
    extremes: [
      { label: "Max", at: [0, 9, 0], value: Math.max(...values) },
      { label: "Min", at: [0, 0, 0], value: Math.min(...values) },
    ] as const,
    deformation: null,
  }
  const model =
    plot === "displacement"
      ? plotModel({ ...common, field: plot, trusted: null })
      : plotModel({ ...common, field: plot, trusted: Uint8Array.from(trusted), singularities: [] })
  return {
    plot,
    model,
    trusted: Float32Array.from(trusted),
    unit,
    valueAt: (i) => values[i] ?? 0,
    trustedAt: (i) => trusted[i] === 1,
  }
}
const probe: ProbeAnchor = { id: 1, resultKey: "r1", nodes: [0, 1, 2], weights: [0.5, 0.25, 0.25] }

describe("probeCallout", () => {
  it("reads the active plot, so switching plots changes the number and unit", () => {
    const stress = probeCallout(probe, field("MPa", [100, 200, 300]), positions, displacement, 0)
    const disp = probeCallout(probe, field("mm", [0, 1, 2]), positions, displacement, 0)
    expect([stress.value, stress.unit]).toEqual([175, "MPa"])
    expect([disp.value, disp.unit]).toEqual([0.75, "mm"])
  })

  it("sits on the deformed shape", () => {
    const flat = probeCallout(probe, field("mm", [0, 1, 2]), positions, displacement, 0)
    const bent = probeCallout(probe, field("mm", [0, 1, 2]), positions, displacement, 10)
    expect(flat.at).toEqual([2.5, 2.5, 0])
    expect(bent.at).toEqual([2.5, 2.5, -7.5])
  })

  // A pin at the trusted governing point read "sharp corner" because a far corner of its
  // triangle was excluded. The spot is what its nearest corner is.
  it("says the spot is a sharp corner when its nearest corner is excluded, not any corner", () => {
    const farExcluded = field("MPa", [100, 200, 900], [1, 1, 0])
    expect(probeCallout(probe, farExcluded, positions, displacement, 0).singular).toBe(false)
    const nearExcluded = field("MPa", [900, 200, 100], [0, 1, 1])
    expect(probeCallout(probe, nearExcluded, positions, displacement, 0).singular).toBe(true)
  })
})

describe("plotCallouts", () => {
  const mesh = { key: "r1", positions, displacement }

  it("drops probes placed on another run", () => {
    const keys = plotCallouts(
      field("MPa", [1, 2, 3]),
      [probe, { ...probe, id: 2, resultKey: "r0" }],
      mesh,
    )
    expect(keys.map((c) => c.key)).toEqual(["Max", "probe1"])
  })

  it("moves Max/Min callouts with the nearest vertex's displacement", () => {
    const [max] = plotCallouts(field("MPa", [1, 2, 3]), [], mesh)
    expect(max?.shift).toEqual([0, 0, -2])
  })
})

// The trusted peak is the number an engineer looks for first; it was once lost to a render race.
describe("Max/Min callouts", () => {
  const mesh = { key: "r1", positions, displacement }
  it("always show the trusted Max for stress and displacement, and not the Min", () => {
    const c = plotCallouts(field("MPa", [0, 150, 300]), [], mesh)
    expect(c.map((x) => x.label)).toEqual(["Max"])
    expect(c[0]?.text).toBe("300 MPa")
  })
  it("show the Min for factor of safety, where the low end is the one that matters", () => {
    const c = plotCallouts(field("", [1, 2, 3]), [], mesh)
    expect(c.map((x) => x.label)).toEqual(["Min"])
  })
})

// Audit #15 and #17: "Probe 2 0 MPa" ran the name into the value, and "Singular 1 +32%" was
// cryptic. Every callout reads "name: value", and a singular spot says why it has no number.
describe("callout wording", () => {
  const mesh = { key: "r1", positions, displacement }
  it("separates the name from the value", () => {
    const [max, p] = plotCallouts(field("MPa", [10, 10, 10]), [probe], mesh)
    expect(max && calloutLine(max)).toBe("Max: 10 MPa")
    expect(p && calloutLine(p)).toBe("Probe 1: 10 MPa")
  })
  // A probe on an unloaded corner read "0.00006067 MPa" on a 0 to 202 MPa scale: solver noise.
  it("reads a value far below the legend's resolution at the legend's resolution", () => {
    const f = field("MPa", [0.00006067, 100, 200])
    const zero: ProbeAnchor = { ...probe, weights: [1, 0, 0] }
    const p = plotCallouts(f, [zero], mesh)[1]
    expect(p && calloutLine(p)).toBe(`Probe 1: ${f.model.format(0.00006067)} MPa`)
    const real = plotCallouts(f, [{ ...probe, weights: [0, 1, 0] }], mesh)[1]
    expect(real?.text).toBe("100 MPa")
  })
  // The live demo: "Sharp corner: left out" read as a fault. One wording, from the singularity
  // record (its name), on the part, in the legend and in the verdict.
  // Dry run 4: on the safety-factor plot it said "excluded from max", where it is the minimum.
  // The words are the same on every plot.
  it("calls a singular spot by its record's name, left out, with its two meshes' stress", () => {
    const spot = singularCallouts(
      [
        {
          at: [0, 0, 0],
          name: "a sharp corner",
          region: "r",
          stress: { first: 118, refined: 152 },
        },
      ],
      mesh,
    )[0]
    expect(spot && calloutLine(spot)).toBe("A sharp corner, left out: 118 → 152 MPa when refined")
    // A run saved before both stresses were kept says only why there is no number.
    const old = singularCallouts(
      [{ at: [0, 0, 0], region: "the edge of hole 2", stress: null }],
      mesh,
    )[0]
    expect(old && calloutLine(old)).toBe("The edge of hole 2, left out")
    for (const unit of ["MPa", "mm", ""]) {
      const inside = plotCallouts(field(unit, [900, 200, 100], [0, 1, 1]), [probe], mesh)
      expect(inside.map(calloutLine), unit).toContain("Probe 1: left out, not a real stress")
    }
  })
})

// Dry run 3: a pin at the weakest spot read "Probe 1: 4.889" beside "Min: 4.89". One number
// formatter for both, and one label when they are the same spot.
describe("a probe on an extreme", () => {
  const mesh = { key: "r1", positions, displacement }
  const sf = field("", [4.889, 6, 9])

  it("prints a value as the extreme's callout prints it", () => {
    const elsewhere: ProbeAnchor = { ...probe, nodes: [1, 0, 2], weights: [0, 0, 0] }
    const same = { ...sf, valueAt: (i: number) => (i === 1 ? 4.889 : 0) }
    const [min, probed] = plotCallouts(same, [{ ...elsewhere, weights: [1, 0, 0] }], mesh)
    expect(min?.label).toBe("Min")
    expect(probed?.text).toBe(min?.text)
  })

  it("shares the extreme's label when it sits on the same spot", () => {
    const onMin: ProbeAnchor = { ...probe, weights: [1, 0, 0] }
    const c = plotCallouts(sf, [onMin], mesh)
    expect(c.map(calloutLine)).toEqual(["Min: 4.89, probe 1"])
  })
})
