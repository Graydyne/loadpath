import { type StaticSummary, staticResultsOf } from "@loadpath/contracts"
import { beforeAll, describe, expect, it } from "vitest"
import type { Session } from "../src/index.ts"
import { example, fail, newSession, ok, solve, valueOf } from "./helpers.ts"

/*
 * results.render's plot options on a solved L-bracket, as an agent asks for them: the deformation
 * scale, the legend range, the below-target view, P1 and P3, and the summary's share below the
 * target that the below-target legend states.
 */

let session: Session
let summary: StaticSummary

const render = async (args: Record<string, unknown>) =>
  valueOf(
    "results.render",
    await ok(session, { cmd: "results.render", width: 320, height: 240, ...args }),
  )

beforeAll(async () => {
  session = newSession()
  await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
  await ok(session, { cmd: "material.assign", material: "al-6061-t6" })
  await ok(session, {
    cmd: "support.add",
    kind: "fixed",
    target: { query: { kind: "hole", normal: "+Z" } },
  })
  await ok(session, {
    cmd: "load.add",
    kind: "force",
    target: "face.top",
    value: "500 N",
    direction: "-Z",
  })
  await ok(session, { cmd: "mesh.set", size: "4 mm" })
  summary = await solve(session)
}, 240_000)

describe("results.render plot options", () => {
  it("states the deformation scale, automatic or set, and outlines the undeformed shape", async () => {
    const auto = await render({ field: "vonMises", deformed: "auto", undeformed: true })
    expect(auto.annotations.notes.some((n) => /^Deformation ×[\d.,]+, automatic$/.test(n))).toBe(
      true,
    )
    expect(auto.annotations.notes).toContain("Outline: the undeformed shape")
    const trueScale = await render({ field: "vonMises", deformed: 1 })
    expect(trueScale.annotations.notes).toContain("Deformation ×1, true scale")
  })

  it("ends the stress legend at yield when asked", async () => {
    const r = await render({ field: "vonMises", range: "limit" })
    expect(r.annotations.notes).toContain("Scale ends at yield")
  })

  it("splits the safety factor at the target and states the share below it", async () => {
    const sf = staticResultsOf(summary)?.peaks.safetyFactor
    expect(sf?.belowTarget).not.toBeNull()
    expect(sf?.belowTarget).toBeGreaterThanOrEqual(0)
    expect(sf?.belowTarget).toBeLessThanOrEqual(1)
    const r = await render({ field: "safetyFactor", fos: "belowTarget" })
    expect(r.annotations.notes.some((n) => n.endsWith("of the volume"))).toBe(true)
  })

  it("draws P1 and P3 centred on zero", async () => {
    for (const field of ["principalMax", "principalMin"] as const) {
      const r = await render({ field })
      expect(r.annotations.notes).toContain("Red tension, blue compression")
    }
  })

  it("refuses the below-target view on any plot but the safety factor", async () => {
    await fail(session, { cmd: "results.render", field: "vonMises", fos: "belowTarget" })
  })
})
