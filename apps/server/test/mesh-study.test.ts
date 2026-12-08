import { join } from "node:path"
import type { SessionEvent } from "@loadpath/contracts"
import { toolChildren } from "@loadpath/tools/testing"
import { describe, expect, it } from "vitest"
import { claude, example, fail, maya, newSession, ok, staticOf, valueOf } from "./helpers.ts"

/*
 * study.converge end to end (spec 33): the quarter plate with a hole in tension (Kt ≈ 3), solved
 * on the verdict mesh and two coarser ones, judged by the three-mesh GCI.
 */

const PLATE = join(
  import.meta.dirname,
  "..",
  "..",
  "..",
  "benchmarks",
  "cases",
  "plate-hole-kt",
  "part.step",
)

const plate = async (size: string, events: SessionEvent[] = []) => {
  const session = newSession()
  session.subscribe((e) => events.push(e))
  await ok(session, { cmd: "geometry.import", path: PLATE })
  await ok(session, {
    cmd: "material.assign",
    custom: {
      name: "Structural steel",
      E: "210 GPa",
      nu: 0.3,
      density: "7.85 g/cm^3",
      yield: "250 MPa",
    },
  })
  for (const normal of ["-X", "-Y", "-Z"])
    await ok(session, {
      cmd: "support.add",
      kind: "sliding",
      target: { query: { kind: "plane", normal } },
    })
  await ok(session, {
    cmd: "load.add",
    kind: "pressure",
    target: { query: { kind: "plane", normal: "+X" } },
    value: "-10 MPa",
  })
  await ok(session, { cmd: "mesh.set", size })
  return session
}

describe("study.converge", () => {
  it("refuses with MeshStudyUnavailable when there are no up-to-date results", async () => {
    const session = await plate("2.5 mm")
    const error = await fail(session, { cmd: "study.converge" }, claude)
    expect(error).toMatchObject({ code: "MeshStudyUnavailable", retry: "after-fix" })
    expect(error.fix).toContain('{"cmd":"study.run"}')
  })

  it("refuses coarse meshes that would not fit through a wall, and a finer study above its cap", async () => {
    const session = await plate("2.5 mm")
    await ok(session, { cmd: "study.run" })
    const summary = staticOf(
      valueOf("study.converge", await ok(session, { cmd: "study.converge" }, claude)),
    )
    const study = summary.meshStudy
    expect(study?.direction).toBe("finer")
    expect(study?.meshes).toEqual([])
    expect(study?.reason).toMatch(/more than twice as long as a 2.5 mm wall is thick/)
    expect(study?.reason).toMatch(/region "peak"/)
    expect(study?.quantities.every((q) => q.status === "unavailable")).toBe(true)
    // No number, so the check says why instead of passing.
    const check = summary.quality.checks.find((c) => c.id === "meshIndependence")
    expect(check?.status).toBe("warn")
  }, 300_000)

  it("solves two coarser meshes and puts the three-mesh study in the run's summary", async () => {
    const session = await plate("1.25 mm")
    await ok(session, { cmd: "study.run" })
    const before = staticOf(
      valueOf("results.summary", await ok(session, { cmd: "results.summary" })),
    )
    const reply = await ok(session, { cmd: "study.converge" }, claude)
    const summary = staticOf(valueOf("study.converge", reply))
    const study = summary.meshStudy
    expect(study).toBeDefined()
    if (study === undefined) return
    // The verdict's own numbers are the fine mesh's: never changed by the study (G2).
    expect(summary.peaks.vonMises).toEqual(before.peaks.vonMises)
    expect(summary.peaks.safetyFactor.min).toBe(before.peaks.safetyFactor.min)
    expect(study.direction).toBe("coarser")
    expect(study.meshes.map((m) => m.factor)).toEqual([1, 1.5, 2.25])
    const [fine, medium, coarse] = study.meshes
    expect(fine?.elements).toBe(before.mesh.elements)
    // Systematic coarsening: each mesh has fewer elements and a larger effective size.
    expect((medium?.elements ?? 0) < (fine?.elements ?? 0)).toBe(true)
    expect((coarse?.elements ?? 0) < (medium?.elements ?? 0)).toBe(true)
    expect((medium?.h ?? 0) / (fine?.h ?? 1)).toBeGreaterThan(1.15)
    const stress = study.quantities.find((q) => q.quantity === "vonMises")
    expect(stress?.values[0]).toBeCloseTo(before.peaks.vonMises.value ?? 0, 6)
    expect(["band", "independent"]).toContain(stress?.status)
    expect(summary.quality.checks.some((c) => c.id === "meshIndependence")).toBe(true)
    expect(study.timings.meshMs).toBeGreaterThan(0)
    expect(study.timings.solveMs).toBeGreaterThan(0)
    // Asking again replaces the study, never stacks a second check.
    const again = staticOf(
      valueOf("study.converge", await ok(session, { cmd: "study.converge" }, claude)),
    )
    expect(again.quality.checks.filter((c) => c.id === "meshIndependence")).toHaveLength(1)
    expect(toolChildren()).toEqual([])
  }, 300_000)

  it("is cancelled like a run: the results are as they were", async () => {
    const events: SessionEvent[] = []
    const session = await plate("1.25 mm", events)
    await ok(session, { cmd: "study.run" })
    const before = staticOf(
      valueOf("results.summary", await ok(session, { cmd: "results.summary" })),
    )
    const converging = session.execute({ cmd: "study.converge" }, maya)
    await new Promise<void>((done) => {
      const poll = setInterval(() => {
        if (events.some((e) => e.type === "run.progress")) {
          clearInterval(poll)
          done()
        }
      }, 5)
    })
    const cancelled = await ok(session, { cmd: "study.cancel" }, claude)
    expect(cancelled.value).toEqual({ cancelled: "converge" })
    expect(await converging).toMatchObject({ ok: false, error: { code: "RunCancelled" } })
    const after = staticOf(
      valueOf("results.summary", await ok(session, { cmd: "results.summary" })),
    )
    expect(after).toEqual(before)
    expect(after.meshStudy).toBeUndefined()
    expect(toolChildren()).toEqual([])
  }, 300_000)

  it("reuses the run's excluded regions by position: no singularity check, and they keep growing", async () => {
    // The L-bracket held at its bolt holes: their edges are singular and excluded.
    const events: SessionEvent[] = []
    const session = newSession()
    session.subscribe((e) => events.push(e))
    await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
    await ok(session, {
      cmd: "selection.name",
      name: "holes.mount",
      target: { query: { kind: "hole", normal: "+Z" } },
    })
    await ok(session, { cmd: "material.assign", material: "al-6061-t6" })
    await ok(session, { cmd: "support.add", kind: "fixed", target: "holes.mount[*]" })
    await ok(session, {
      cmd: "load.add",
      kind: "force",
      target: "face.top",
      value: "500 N",
      direction: "-Z",
    })
    await ok(session, { cmd: "study.run" })
    const before = staticOf(
      valueOf("results.summary", await ok(session, { cmd: "results.summary" })),
    )
    expect(before.singularities.length).toBeGreaterThan(0)
    const from = events.length
    const summary = staticOf(
      valueOf("study.converge", await ok(session, { cmd: "study.converge" }, claude)),
    )
    const stages = events
      .slice(from)
      .flatMap((e) => (e.type === "run.progress" ? [e.progress.stage] : []))
    expect(new Set(stages)).toEqual(new Set(["meshing", "solving"]))
    const study = summary.meshStudy
    // The fine mesh's trusted peak is the verdict's: the same mask, applied by position.
    const stress = study?.quantities.find((q) => q.quantity === "vonMises")
    expect(stress?.values[0]).toBe(before.peaks.vonMises.value)
    // A singularity has no mesh-independent value: never a band.
    expect(study?.excluded.length).toBe(before.singularities.length)
    for (const region of study?.excluded ?? []) expect(region.status).not.toBe("band")
  }, 300_000)
})
