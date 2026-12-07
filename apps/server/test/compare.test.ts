import {
  type RenderResult,
  type RunComparison,
  type StaticSummary,
  staticResultsOf,
} from "@loadpath/contracts"
import { beforeAll, describe, expect, it } from "vitest"
import type { Session } from "../src/index.ts"
import { example, fail, newSession, ok, solve } from "./helpers.ts"

/*
 * Two runs of the l-bracket compared (results.compare, the summary's `compared`, results.render
 * compare): the load doubled on the same mesh, then the mesh made finer.
 */

let session: Session
let first: StaticSummary
let second: StaticSummary

const setLoad = async (value: string) => {
  const snap = session.snapshot()
  const load = snap.items.find((i) => i.kind === "load")
  if (load === undefined) throw new Error("no load")
  await ok(session, { cmd: "item.update", id: load.id, patch: { value } })
}

const compared = async (): Promise<RunComparison> =>
  (await ok(session, { cmd: "results.compare" })).value as RunComparison

const picture = async (compare: "side-by-side" | "difference", field = "vonMises") =>
  (
    await ok(session, {
      cmd: "results.render",
      field,
      view: "iso",
      width: 800,
      height: 400,
      compare,
    })
  ).value as RenderResult

const peakStress = (s: StaticSummary) => staticResultsOf(s)?.peaks.vonMises.value ?? Number.NaN

const pngSize = (r: RenderResult) => {
  const bytes = Buffer.from(r.base64, "base64")
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }
}

beforeAll(async () => {
  session = newSession()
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
  await ok(session, { cmd: "mesh.set", size: "4 mm" })
  first = await solve(session)
  await setLoad("1000 N")
  second = await solve(session)
}, 240_000)

describe("comparing two runs on the same mesh", () => {
  it("says what changed, with the peaks of both runs", async () => {
    const c = await compared()
    expect(c.sameMesh).toBe(true)
    expect(c.sameSetup).toBe(false)
    expect(c.differenceUnavailable).toBeNull()
    const stress = c.changes.find((x) => x.quantity === "vonMises")
    expect(stress?.from).toBeCloseTo(peakStress(first), 6)
    expect(stress?.to).toBeCloseTo(peakStress(second), 6)
    // Linear static: twice the load, twice the stress.
    expect(stress?.changePct).toBeCloseTo(100, 0)
    expect(c.sentence).toContain(stress?.text ?? "?")
  })

  it("is in the summary and the snapshot too, the same comparison", async () => {
    const c = await compared()
    const summary = (await ok(session, { cmd: "results.summary" })).value as StaticSummary
    expect(summary.compared).toEqual(c)
    const previous = session.snapshot().previousResults
    expect(previous?.comparison).toEqual(c)
    // The previous run's fields are its own blobs, still served next to this run's.
    const id = previous?.fields?.vonMises.blob ?? ""
    expect(id).not.toBe(session.snapshot().results?.fields?.vonMises.blob)
    expect(session.blob(id)?.data.byteLength).toBeGreaterThan(0)
  })

  it("draws both runs side by side in one picture on one scale", async () => {
    const r = await picture("side-by-side")
    expect(pngSize(r)).toEqual({ width: 800, height: 400 })
    const titles = r.annotations.title.join(" | ")
    expect(titles).toContain("Previous run: ")
    expect(titles).toContain("This run: ")
    expect(r.annotations.notes).toContain("One scale for both runs")
    // The shared legend reaches the larger run's peak.
    const top = Number((r.annotations.legend?.range ?? [0, 0])[1])
    expect(top).toBeGreaterThanOrEqual(peakStress(second) * 0.999)
  })

  it("draws this run minus the previous one", async () => {
    const r = await picture("difference")
    expect(r.annotations.legend?.heading).toBe("Change in von Mises stress (MPa)")
    const [lo, hi] = r.annotations.legend?.range ?? [0, 0]
    expect(lo).toBeLessThan(0)
    expect(hi).toBeGreaterThan(0)
  })
})

describe("after the mesh changes", () => {
  beforeAll(async () => {
    await ok(session, { cmd: "mesh.set", size: "6 mm" })
    await solve(session)
  }, 240_000)

  it("refuses a difference plot and says why in plain words", async () => {
    const c = await compared()
    expect(c.sameMesh).toBe(false)
    expect(c.differenceUnavailable).toMatch(/different meshes .* nodes/)
    const error = await fail(session, {
      cmd: "results.render",
      field: "vonMises",
      compare: "difference",
    })
    expect(error.message).toBe(c.differenceUnavailable)
  })

  it("still draws them side by side", async () => {
    expect(pngSize(await picture("side-by-side")).width).toBe(800)
  })
})
