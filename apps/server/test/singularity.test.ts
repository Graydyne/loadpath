import { type StaticSummary, materialLibrary } from "@loadpath/contracts"
import { beforeAll, describe, expect, it } from "vitest"
import { FACE_ID, example, newSession, ok, textsOf, solve as solved } from "./helpers.ts"

/*
 * PRD scenario 5: a sharp inside corner is a stress singularity (its peak grows without limit
 * as the mesh is refined), a filleted one is not. The bracket's base is fixed and the top of the
 * upright pushed sideways, so the inside corner carries the bending (M = 500 N × 25 mm).
 * A 2 mm mesh resolves the corner well enough to tell the two apart: measured growth on halving
 * the local size is +25–32% at the sharp corner and +1–8% at the fillet.
 */

const solve = async (part: string): Promise<StaticSummary> => {
  const session = newSession()
  await ok(session, { cmd: "geometry.import", path: example(part) })
  await ok(session, { cmd: "material.assign", material: "al-6061-t6" })
  await ok(session, { cmd: "support.add", kind: "fixed", target: "face.bottom" })
  await ok(session, {
    cmd: "load.add",
    kind: "force",
    target: "face.top",
    value: "500 N",
    direction: "+Y",
  })
  await ok(session, { cmd: "mesh.set", size: "2 mm" })
  return solved(session)
}

let sharp: StaticSummary
let fillet: StaticSummary

beforeAll(async () => {
  ;[sharp, fillet] = await Promise.all([solve("l-bracket"), solve("l-bracket-fillet")])
  for (const [name, s] of [
    ["sharp", sharp],
    ["fillet", fillet],
  ] as const) {
    console.warn(
      name,
      s.verdict.headline,
      "|",
      s.verdict.detail,
      "|",
      JSON.stringify(s.singularities),
      "|",
      JSON.stringify(s.quality.checks),
    )
  }
})

describe("scenario 5: refusing a misleading number at a sharp corner", () => {
  it("flags the sharp inside corner as a singularity and advises a fillet", () => {
    const corner = sharp.singularities.find((s) => s.edge !== undefined)
    expect(corner?.region).toBe("the inside corner between the base and the wall")
    expect(corner?.growthPct).toBeGreaterThan(10)
    expect(corner?.advice).toMatch(/fillet of at least \d+(\.\d)? mm/)
    expect(sharp.quality.badge).toBe("amber")
    expect(sharp.quality.checks.find((c) => c.id === "singularity")?.status).toBe("warn")
    expect(corner?.why).toMatch(/sharp inside corner has no finite peak stress/)
  })

  it("names places in words, never a raw face or edge id", () => {
    for (const s of [sharp, fillet]) expect(textsOf(s).filter((t) => FACE_ID.test(t))).toEqual([])
  })

  it("keeps the verdict detail to one short sentence about the weakest spot", () => {
    for (const s of [sharp, fillet]) {
      expect(s.verdict.detail).toMatch(/^Weakest at /)
      expect(s.verdict.detail.split(/(?<=\.) /)).toHaveLength(1)
      for (const g of s.singularities) {
        expect(g.advice.split(/(?<=\.) /)).toHaveLength(1)
        expect(g.why.split(/(?<=\.) /)).toHaveLength(1)
      }
    }
  })

  it("excludes the corner from the trusted peak", () => {
    const peak = sharp.peaks.vonMises
    expect(peak.value).not.toBeNull()
    expect(sharp.peaks.governing?.region).not.toMatch(/inside corner/)
    expect(sharp.peaks.safetyFactor.min).toBeCloseTo(
      (materialLibrary["al-6061-t6"].yield ?? NaN) / (peak.value ?? NaN),
      6,
    )
  })

  it("does not flag the filleted corner", () => {
    expect(fillet.singularities.filter((s) => s.edge !== undefined)).toEqual([])
    expect(fillet.singularities.filter((s) => /fillet|inside corner/.test(s.region))).toEqual([])
    expect(fillet.singularities.map((g) => g.why).join(" ")).not.toMatch(/sharp inside corner/)
    expect(fillet.quality.checks.find((c) => c.id === "convergence")?.status).toBe("pass")
  })

  it("keeps both results in equilibrium", () => {
    for (const s of [sharp, fillet]) {
      expect(s.quality.checks.find((c) => c.id === "equilibrium")?.status).toBe("pass")
      expect(s.appliedTotal[1]).toBeCloseTo(500, 3)
    }
  })
})
