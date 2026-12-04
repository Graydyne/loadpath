import { readFile } from "node:fs/promises"
import {
  type RunAnswered,
  type SessionEvent,
  type StaticSummary,
  materialLibrary,
} from "@loadpath/contracts"
import { beforeAll, describe, expect, it } from "vitest"
import type { PointProbe, RegionProbe, Session } from "../src/index.ts"
import {
  FACE_ID,
  claude,
  example,
  fail,
  maya,
  newSession,
  ok,
  tempDir,
  textsOf,
  reportText,
} from "./helpers.ts"

/** Aluminium 6061-T6, as the material library has it. */
const YIELD = materialLibrary["al-6061-t6"].yield ?? NaN
/*
 * PRD scenario 1: Maya imports the L bracket, fixes the two bolt holes, puts 500 N down on the
 * tab, sets aluminium 6061 and a target of 2, and runs. A 3 mm mesh keeps the test quick; the
 * quality block must still be complete and the numbers sane.
 */

let session: Session
let summary: StaticSummary
const events: SessionEvent["type"][] = []
let busyFix = ""
let summaryReadDuringRun: StaticSummary | string | undefined
let busyDuringRun: string | undefined

beforeAll(async () => {
  session = newSession()
  session.subscribe((e) => events.push(e.type))
  await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
  const holes = await ok(session, {
    cmd: "geometry.query",
    target: { query: { kind: "hole", normal: "+Z" } },
  })
  const names = (holes.value as { matches: { name: string }[] }).matches.map((m) => m.name)
  if (names.length !== 2) throw new Error(`expected two mount holes, found ${names.join(", ")}`)
  await ok(session, {
    cmd: "selection.name",
    name: "holes.mount",
    target: { query: { kind: "hole", normal: "+Z" } },
  })
  await ok(session, { cmd: "material.assign", material: "al-6061-t6" })
  await ok(session, {
    cmd: "support.add",
    kind: "fixed",
    target: "holes.mount[*]",
    name: "Bolt holes",
  })
  await ok(
    session,
    { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
    claude,
  )
  await ok(session, { cmd: "study.set", targetSafetyFactor: 2, name: "Bracket static" })
  await ok(session, { cmd: "mesh.set", size: "3 mm" })
  events.length = 0
  const run = session.execute({ cmd: "study.run" }, maya)
  const waited = session.execute({ cmd: "results.summary" }, claude)
  const busy = await session.execute({ cmd: "material.assign", material: "steel-1018" }, maya)
  busyDuringRun = busy.ok ? undefined : busy.error.code
  busyFix = busy.ok ? "" : busy.error.fix
  const result = await run
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`)
  summary = (result.value as RunAnswered).summary as StaticSummary
  const read = await waited
  summaryReadDuringRun = read.ok ? (read.value as StaticSummary) : read.error.code
})

describe("scenario 1: Maya checks a bracket", () => {
  it("rejects study changes while the run is in progress", () => {
    expect(busyDuringRun).toBe("Busy")
  })

  it("says how to wait in terms any client has, not server internals", () => {
    expect(busyFix).toContain("job.ended")
    expect(busyFix).toContain("results.summary")
    expect(busyFix).not.toContain("snapshot()")
  })

  it("answers results.summary sent during the run once the run finishes, with its result", () => {
    expect(summaryReadDuringRun).toEqual(summary)
  })

  it("streams progress and finishes with the summary", () => {
    expect(events[0]).toBe("run.progress")
    expect(events).toContain("run.finished")
    expect(events.filter((e) => e === "run.failed")).toEqual([])
    expect(session.snapshot().run).toEqual({ state: "idle" })
  })

  it("returns a full quality block with equilibrium passing", () => {
    expect(["green", "amber"]).toContain(summary.quality.badge)
    expect(summary.status).not.toBe("refused")
    const byId = Object.fromEntries(summary.quality.checks.map((c) => [c.id, c]))
    expect(Object.keys(byId).toSorted()).toEqual([
      "convergence",
      "equilibrium",
      "mesh",
      "rigidBody",
      "singularity",
      "solver",
    ])
    expect(byId["equilibrium"]?.status).toBe("pass")
    expect(byId["rigidBody"]?.status).toBe("pass")
    expect(summary.appliedTotal[2]).toBeCloseTo(-500, 3)
    const reaction = summary.reactions[0]
    expect(summary.reactions).toHaveLength(1)
    expect(reaction?.name).toBe("Bolt holes")
    expect(reaction?.force[2]).toBeCloseTo(500, 0)
  })

  it("reports sane peak stress and safety factor against the target", () => {
    const vm = summary.peaks.vonMises.value ?? NaN
    // Hand check: the 5 mm base bends between the upright and the bolts, M ≈ 500 N × 20 mm over
    // a 60 × 5 mm section → σ ≈ 6M / (b t²) = 40 MPa nominal; holes concentrate it 2–3×.
    expect(vm).toBeGreaterThan(30)
    expect(vm).toBeLessThan(250)
    // The run is judged against the library's yield, and the factor is that yield over the peak.
    expect(summary.limits.yield).toBe(YIELD)
    const sf = summary.peaks.safetyFactor.min ?? NaN
    expect(sf).toBeCloseTo(YIELD / vm, 6)
    expect(summary.peaks.safetyFactor.target).toBe(2)
    expect(summary.verdict.pass).toBe(sf >= 2)
    expect(summary.verdict.headline).toMatch(
      /^(Holds|Fails|Yields): safety factor \d+\.\d+ against a target of 2\./,
    )
    expect(summary.peaks.displacement.value).toBeGreaterThan(0)
    expect(summary.peaks.displacement.value).toBeLessThan(1)
    expect(summary.mesh.size).toBe(3)
  })

  it("names regions in words, never face ids", () => {
    expect(summary.verdict.detail).toContain("Weakest at the ")
    expect(summary.peaks.governing?.region).toMatch(/\bbase\b/)
    expect(textsOf(summary).filter((t) => FACE_ID.test(t))).toEqual([])
  })

  it("publishes skin fields as blobs aligned with the skin", () => {
    const results = session.snapshot().results
    expect(results?.stale).toBe(false)
    const skin = results?.skin
    const fields = results?.fields
    if (skin === null || skin === undefined || fields === null || fields === undefined) {
      throw new Error("no fields")
    }
    const positions = session.blob(skin.positions)
    const vm = session.blob(fields.vonMises.blob)
    const disp = session.blob(fields.displacement.blob)
    expect(positions?.meta).toMatchObject({
      dtype: "float32",
      itemSize: 3,
      length: skin.vertices * 3,
    })
    expect(vm?.meta).toMatchObject({ dtype: "float32", itemSize: 1, length: skin.vertices })
    expect(disp?.meta.length).toBe(skin.vertices * 3)
    expect(session.blob(skin.indices)?.meta.length).toBe(skin.triangles * 3)
    expect(session.blob(skin.faceIds)?.meta.length).toBe(skin.triangles)
    const faceIds = new Uint32Array(
      session.blob(skin.faceIds)?.data.slice().buffer ?? new ArrayBuffer(0),
    )
    expect(faceIds.every((f) => f > 0)).toBe(true)
    expect(fields.vonMises.range[1]).toBeGreaterThanOrEqual(
      summary.peaks.vonMises.value ?? Infinity,
    )
  })

  it("probes a point by interpolation and a face region by min/max/mean", async () => {
    const point = (await ok(session, { cmd: "results.probe", at: [30, 20, 2.5] }))
      .value as PointProbe
    expect(point.method).toBe("interpolated")
    expect(point.vonMises).toBeGreaterThan(0)
    expect(point.safetyFactor).toBeCloseTo(YIELD / point.vonMises, 6)
    const outside = (await ok(session, { cmd: "results.probe", at: [30, 20, 50] }))
      .value as PointProbe
    expect(outside.method).toBe("nearest-node")
    expect(outside.note).toMatch(/outside the part/)
    const top = (await ok(session, { cmd: "results.probe", at: "face.top" })).value as RegionProbe
    expect(top.displacementMagnitude.max).toBeGreaterThanOrEqual(top.displacementMagnitude.mean)
    expect(top.displacementMagnitude.mean).toBeGreaterThanOrEqual(top.displacementMagnitude.min)
    expect(top.vonMises.max).toBeLessThanOrEqual(summary.peaks.vonMises.value ?? Infinity)
  })

  it("renders a PNG through the headless renderer", async () => {
    const result = await ok(
      session,
      { cmd: "results.render", field: "vonMises", view: "iso", width: 320, height: 240 },
      claude,
    )
    const value = result.value as { mimeType: string; base64: string }
    expect(value.mimeType).toBe("image/png")
    expect(Buffer.from(value.base64, "base64").subarray(1, 4).toString()).toBe("PNG")
  })

  it("exports an HTML report and refuses a path that names another format", async () => {
    const path = `${tempDir()}/report.html`
    await ok(session, { cmd: "report.export", path }, maya)
    expect(reportText(await readFile(path, "utf8"))).toContain(summary.verdict.headline)
    expect(
      (await fail(session, { cmd: "report.export", path: "r.pdf", format: "html" })).code,
    ).toBe("InvalidCommand")
  })

  it("marks results stale after a change instead of reporting them as current", async () => {
    await ok(session, { cmd: "item.update", id: "load-1", patch: { value: "750 N" } })
    expect(session.snapshot().results?.stale).toBe(true)
    expect((await fail(session, { cmd: "results.summary" })).code).toBe("ResultsStale")
    await ok(session, { cmd: "history.undo" })
    expect(session.snapshot().results?.stale).toBe(false)
    expect((await ok(session, { cmd: "results.summary" })).value).toEqual(summary)
  })
})
