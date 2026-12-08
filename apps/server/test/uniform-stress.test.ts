import type { StaticSummary } from "@loadpath/contracts"
import { describe, expect, it } from "vitest"
import { answer, example, newSession, ok, staticOf } from "./helpers.ts"

/*
 * A bar pulled along its axis, held by sliding supports that leave its Poisson contraction free,
 * has the same stress everywhere (the benchmark case axial-bar). Its surface stresses differ only
 * in rounding (99.999 MPa ± 1e-9), so no node stands out as a hot spot. The check used to take
 * the three highest rounding errors as hot spots and refine the mesh around them.
 */

const plane = (normal: string) => ({ query: { kind: "plane", normal } })

const pullBar = async (supports: readonly unknown[]): Promise<StaticSummary> => {
  const session = newSession()
  await ok(session, { cmd: "geometry.import", path: example("cantilever") })
  await ok(session, {
    cmd: "material.assign",
    custom: { name: "Steel", E: "210 GPa", nu: 0.3, density: "7.85 g/cm^3" },
  })
  for (const support of supports) await ok(session, support)
  await ok(session, {
    cmd: "load.add",
    kind: "force",
    target: plane("+X"),
    value: "10 kN",
    direction: "+X",
  })
  await ok(session, { cmd: "mesh.set", size: "5 mm" })
  await ok(session, { cmd: "study.run" })
  return staticOf(await answer(session, { cmd: "results.summary" }))
}

const sliding = ["-X", "-Y", "-Z"].map((normal) => ({
  cmd: "support.add",
  kind: "sliding",
  target: plane(normal),
}))
const fixedRoot = [{ cmd: "support.add", kind: "fixed", target: plane("-X") }]

describe("hot spots of a bar in tension", () => {
  it("finds none when the stress is uniform, so the first mesh is the answer", async () => {
    const summary = await pullBar(sliding)
    expect(summary.quality.checks.find((c) => c.id === "singularity")?.message).toBe(
      "No stress hot spots to check.",
    )
    expect(summary.singularities).toEqual([])
    expect(summary.peaks.vonMises.value).toBeCloseTo(100, 1)
  })

  // A fixed root stops the bar contracting sideways there, so the edge of the fixed face is
  // genuinely singular. On this mesh it stands only 2% above the rest of the surface.
  it("still checks the edge of a fixed root, and finds it singular", async () => {
    const summary = await pullBar(fixedRoot)
    expect(summary.singularities.length).toBeGreaterThan(0)
    expect(summary.singularities[0]?.growthPct).toBeGreaterThan(10)
  })
})
