import type {
  PointProbe,
  RegionProbe,
  RenderResult,
  StaticSummary,
  StudySnapshot,
} from "@loadpath/contracts"
import { beforeAll, describe, expect, it } from "vitest"
import type { Session } from "../src/index.ts"
import { example, newSession, ok, solve } from "./helpers.ts"

/*
 * Every surface that shows a result number (summary, render legend and callouts, probe, snapshot
 * field ranges) must show the same number for the same run. Scenario 1 at a 3 mm mesh: both
 * holes are fixed and the edges of the holes are singular. Each rim's exclusion is 2 mm (0.4 x the
 * 5 mm base), so the middle millimetre of each hole wall stays trusted at any mesh size.
 */

let session: Session
let summary: StaticSummary
let snapshot: StudySnapshot

const render = async (field: string, stress?: string): Promise<RenderResult> =>
  (
    await ok(session, {
      cmd: "results.render",
      field,
      view: "iso",
      ...(stress === undefined ? {} : { stress }),
    })
  ).value as RenderResult

const probe = async (at: unknown) =>
  (await ok(session, { cmd: "results.probe", at })).value as PointProbe | RegionProbe

/**
 * The number a render shows for "Max" or "Min", whether as a callout ("Max 274.1 MPa") or a
 * hidden-view note. Like the app, a render calls out only the extreme that matters (Max for stress
 * and displacement, Min for factor of safety)…
 */
const shown = (image: RenderResult, label: "Max" | "Min"): string => {
  const texts = [...image.annotations.callouts.map((c) => c.text), ...image.annotations.notes]
  const match = texts.map((t) => new RegExp(`^${label} ([0-9.e+-]+)`).exec(t)).find(Boolean)
  if (match?.[1] === undefined) throw new Error(`no ${label} on the ${image.field} render`)
  return match[1]
}

/** …and the other end is the legend's bottom tick, scaled to the trusted minimum. */
const legendBottom = (image: RenderResult): string => {
  const tick = image.annotations.legend?.ticks.at(-1)
  if (tick === undefined) throw new Error(`no legend on the ${image.field} render`)
  return tick
}

/** `text` is `value` rounded to the digits shown. */
const expectShows = (text: string, value: number | null | undefined) => {
  const decimals = text.split(".")[1]?.length ?? 0
  expect(value).not.toBeNull()
  expect(Math.abs(Number(text) - (value ?? NaN))).toBeLessThanOrEqual(0.5 * 10 ** -decimals + 1e-9)
}

const relClose = (a: number | undefined, b: number | null | undefined) => {
  expect(b).not.toBeNull()
  expect(Math.abs((a ?? NaN) - (b ?? NaN))).toBeLessThanOrEqual(1e-6 * Math.abs(b ?? 1))
}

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
  await ok(session, { cmd: "mesh.set", size: "3 mm" })
  await ok(session, { cmd: "study.set", targetSafetyFactor: 2 })
  summary = await solve(session)
  snapshot = session.snapshot()
}, 120_000)

describe("one source for every result number", () => {
  it("agrees on the minimum safety factor: summary, render, probe at its location, snapshot", async () => {
    const sf = summary.peaks.safetyFactor
    expectShows(shown(await render("safetyFactor"), "Min"), sf.min)
    const at = await probe(summary.peaks.governing?.at)
    expect("vonMises" in at && "method" in at).toBe(true)
    const point = at as PointProbe
    relClose(point.safetyFactor ?? undefined, sf.min)
    expect(point.trusted).toBe(true)
    relClose(snapshot.results?.fields?.safetyFactor?.range[0], sf.min)
  })

  it("agrees on the trusted peak and the lowest von Mises", async () => {
    const vm = summary.peaks.vonMises
    const image = await render("vonMises")
    expectShows(shown(image, "Max"), vm.value)
    expect(image.annotations.callouts.some((c) => c.text.startsWith("Min"))).toBe(false)
    expectShows(legendBottom(image), vm.min?.value)
    const range = snapshot.results?.fields?.vonMises.range
    relClose(range?.[1], vm.value)
    relClose(range?.[0], vm.min?.value)
  })

  it("agrees on the largest and smallest displacement, with where the smallest is", async () => {
    const d = summary.peaks.displacement
    const image = await render("displacement")
    expectShows(shown(image, "Max"), d.value)
    expect(image.annotations.callouts.some((c) => c.text.startsWith("Min"))).toBe(false)
    expectShows(legendBottom(image), d.min?.value)
    expect(d.min?.region).toMatch(/hole/)
    const range = snapshot.results?.fields?.displacementMagnitude.range
    relClose(range?.[1], d.value)
    relClose(range?.[0], d.min?.value)
  })

  it("agrees on the element (unaveraged) peak, which is at least the averaged one", async () => {
    const element = summary.peaks.vonMisesElement
    const image = await render("vonMises", "element")
    expectShows(shown(image, "Max"), element?.value)
    relClose(snapshot.results?.fields?.vonMisesElement.range[1], element?.value)
    expect(element?.value ?? 0).toBeGreaterThanOrEqual(summary.peaks.vonMises.value ?? Infinity)
    const point = (await probe(element?.at)) as PointProbe
    expect(point.trusted).toBe(true)
  })

  it("agrees on the largest error estimate and probes it where it is", async () => {
    const error = summary.peaks.error
    const image = await render("error")
    expectShows(shown(image, "Max"), error?.value)
    relClose(snapshot.results?.fields?.error.range[1], error?.value)
    const point = (await probe(error?.at)) as PointProbe
    relClose(point.error, error?.value)
    const convergence = summary.quality.checks.find((c) => c.id === "convergence")
    expect(convergence?.message).toContain(error?.region)
    expect(convergence?.message).not.toMatch(/indicator [0-9.]+ ?%/)
  })
})

describe("probes inside excluded singular regions", () => {
  it("marks a point on a singularity not trusted, naming it", async () => {
    const singularity = summary.singularities[0]
    expect(singularity).toBeDefined()
    const point = (await probe(singularity?.at)) as PointProbe
    expect(point.trusted).toBe(false)
    expect(!point.trusted && point.untrustedReason).toContain(singularity?.region)
  })

  it("leaves out a hole wall's nodes near its singular rims and keeps the middle", async () => {
    const region = (await probe("hole3")) as RegionProbe
    expect(region.excludedNodes).toBeGreaterThan(0)
    expect(region.excludedNodes).toBeLessThan(region.nodes)
    expect(region.trusted).toBe(true)
  })

  it("keeps face statistics trusted when they leave the excluded nodes out", async () => {
    const region = (await probe("face.top")) as RegionProbe
    expect(region.trusted).toBe(true)
  })
})
