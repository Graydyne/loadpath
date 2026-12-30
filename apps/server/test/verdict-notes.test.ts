import type { CustomMaterialJson } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { example, newSession, ok, solve } from "./helpers.ts"

/*
 * Spec 51 L6 and L7: a solved part that barely works, or that moves further than a linear
 * analysis can follow, says so in its verdict notes, with the fix on its largest load.
 */

type Assigned = { readonly material: "al-6061-t6" } | { readonly custom: CustomMaterialJson }

const bracket = async (material: Assigned, load: string, targetSafetyFactor?: number) => {
  const session = newSession()
  await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
  await ok(session, { cmd: "material.assign", ...material })
  await ok(session, {
    cmd: "support.add",
    kind: "fixed",
    target: { query: { kind: "hole", diameter: "6.5 mm ± 0.1 mm" } },
  })
  await ok(session, {
    cmd: "load.add",
    kind: "force",
    target: "face.top",
    value: load,
    direction: "-Z",
  })
  await ok(session, { cmd: "mesh.set", size: "4 mm" })
  if (targetSafetyFactor !== undefined) await ok(session, { cmd: "study.set", targetSafetyFactor })
  return solve(session)
}

describe("verdict notes on what the response says about the inputs", () => {
  it("L6: a part stressed under 0.1 % of yield asks about the load's unit", async () => {
    const summary = await bracket({ material: "al-6061-t6" }, "0.1 N")
    expect(summary.peaks.safetyFactor.min).toBe(1000)
    expect(summary.verdict.notes[0]).toBe(
      "The highest stress is under 0.1 % of yield. If the part should be working hard, check the load's unit (N or kN).",
    )
    const fix = { cmd: "item.update", id: "load-1", patch: { value: "100 N" } }
    expect(summary.verdict.fix).toEqual(fix)
  })

  it("L7: a part that moves over 10 % of its size says a linear analysis cannot follow it", async () => {
    const summary = await bracket(
      {
        custom: {
          name: "Typo",
          E: "210 MPa",
          nu: 0.3,
          density: "7.8 g/cm^3",
          yield: "2000 MPa",
        },
      },
      "1000 N",
      2,
    )
    expect(summary.peaks.safetyFactor.min).toBeGreaterThan(2)
    expect(summary.verdict).toMatchObject({ outcome: "unchecked", pass: null })
    expect(summary.verdict.headline).toMatch(/^No verdict: the part moves [\d.,]+ % of its size/)
    const [note] = summary.verdict.notes
    expect(note).toMatch(
      /^The part moves [\d.,]+ mm, [\d.]+ % of its size\. A linear analysis cannot follow that\. Check the load and modulus units\./,
    )
    expect(summary.verdict.fix).toEqual({
      cmd: "item.update",
      id: "load-1",
      patch: { value: "1 N" },
    })
  })

  it("adds neither to a part working as it should", async () => {
    const summary = await bracket({ material: "al-6061-t6" }, "500 N")
    expect(summary.verdict.notes.join(" ")).not.toMatch(/0\.1 % of yield|of its size/)
  })
})
