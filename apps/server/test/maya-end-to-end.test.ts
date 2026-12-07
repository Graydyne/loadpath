import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import type { StaticSummary } from "@loadpath/contracts"
import { beforeAll, describe, expect, it } from "vitest"
import type { Session } from "../src/index.ts"
import {
  FACE_ID,
  claude,
  example,
  maya,
  newSession,
  ok,
  tempDir,
  textsOf,
  reportText,
  solve,
} from "./helpers.ts"

/*
 * PRD scenario 1 end to end, the way an agent and Maya drive it: default (auto) mesh, the
 * commands an agent writes first, images an agent looks at, and the report Maya sends on.
 *
 * Set LOADPATH_E2E_OUT=<dir> to keep the PNGs and the report for a visual review.
 */

const keep = process.env["LOADPATH_E2E_OUT"]
const out = keep ?? tempDir("loadpath-e2e-")

interface Rendered {
  readonly base64: string
  readonly annotations: {
    readonly title: readonly string[]
    readonly legend: { heading: string; range: [number, number]; ticks: string[] } | null
    readonly callouts: readonly { text: string }[]
    readonly notes: readonly string[]
    readonly key: readonly string[]
  }
}

let session: Session
let summary: StaticSummary
let holes: { name: string }[]
const images: Record<string, Rendered> = {}

const render = async (field: string, extra: object = {}) => {
  const result = await ok(
    session,
    { cmd: "results.render", field, view: "iso", width: 1000, height: 650, ...extra },
    claude,
  )
  const image = result.value as Rendered
  if (keep !== undefined) {
    mkdirSync(out, { recursive: true })
    writeFileSync(join(out, `e2e-${field}.png`), Buffer.from(image.base64, "base64"))
  }
  return image
}

beforeAll(async () => {
  session = newSession()
  await ok(session, { cmd: "geometry.import", path: example("l-bracket") })
  // The shorthand agents write first: a top-level query.
  const query = await ok(session, { cmd: "geometry.query", query: { kind: "hole" } }, claude)
  holes = (query.value as { matches: { name: string }[] }).matches
  await ok(session, { cmd: "material.assign", material: "al-6061-t6" })
  await ok(
    session,
    {
      cmd: "support.add",
      kind: "fixed",
      target: { query: { kind: "hole", smallest: 2 } },
      name: "Bolt holes",
    },
    claude,
  )
  await ok(
    session,
    { cmd: "load.add", kind: "force", target: "face.top", value: "500 N", direction: "-Z" },
    claude,
  )
  await ok(session, { cmd: "study.set", targetSafetyFactor: 2 })
  summary = await solve(session)
  images["vonMises"] = await render("vonMises")
  images["setup"] = await render("setup")
  images["displacement"] = await render("displacement", { deformed: 200 })
  images["safetyFactor"] = await render("safetyFactor")
}, 300_000)

describe("scenario 1 end to end: Maya's bracket at the default mesh", () => {
  it("finds the three holes from a top-level query", () => {
    expect(holes.map((h) => h.name)).toEqual(["hole1", "hole2", "hole3"])
  })

  it("holds with two support singularities excluded, in words without face ids", () => {
    expect(summary.verdict.pass).toBe(true)
    expect(summary.verdict.headline).toMatch(
      /^Holds: safety factor \d+\.\d+ against a target of 2\.$/,
    )
    expect(summary.quality.checks.find((c) => c.id === "equilibrium")?.status).toBe("pass")
    expect(summary.singularities.map((s) => s.region).toSorted()).toEqual([
      "the edge of the left hole on the top of the base",
      "the edge of the right hole on the underside of the base",
    ])
    expect(summary.peaks.vonMises.trusted).toBe(true)
    expect(summary.peaks.governing?.region).toMatch(/^the (top|underside) of the base/)
    expect(textsOf(summary).filter((t) => FACE_ID.test(t))).toEqual([])
  })

  it("draws von Mises the SolidWorks way, scaled to the trusted peak", () => {
    const { annotations } = images["vonMises"] ?? expect.unreachable()
    expect(annotations.title[0]).toBe("Static study · Stress1 (von Mises)")
    expect(annotations.legend?.heading).toBe("von Mises (MPa)")
    expect(annotations.legend?.range[1]).toBeCloseTo(summary.peaks.vonMises.value ?? NaN, 3)
    // The peak is quoted with the legend's digits, as a callout or (if hidden) a note.
    const max = [...annotations.callouts.map((c) => c.text), ...annotations.notes].find((t) =>
      t.startsWith("Max "),
    )
    expect(max?.startsWith(`Max ${annotations.legend?.ticks[0]} MPa`)).toBe(true)
    expect(
      annotations.callouts.filter((c) =>
        /^Sharp corner, excluded: [\d.,]+ → [\d.,]+ MPa when refined$/.test(c.text),
      ).length,
    ).toBeGreaterThan(0)
  })

  it("titles displacement and factor of safety plots with their units and scale", () => {
    const disp = images["displacement"]?.annotations
    // One title line; the deformation scale is a legend footer note, as in the app.
    expect(disp?.title).toEqual(["Static study · Displacement1 (Res disp)"])
    expect(disp?.notes).toContain("Deformation ×200")
    expect(disp?.legend?.heading).toBe("URES (mm)")
    const fos = images["safetyFactor"]?.annotations
    expect(fos?.legend?.heading).toBe("Factor of Safety")
    expect([...(fos?.callouts ?? []).map((c) => c.text), ...(fos?.notes ?? [])]).toContainEqual(
      expect.stringMatching(/^Min \d/),
    )
  })

  it("draws fixtures only where they can be seen and says one bolt hole is hidden", () => {
    // In the iso view hole1 sits behind the wall; hole3 is in plain sight.
    expect(images["setup"]?.annotations.key).toEqual([
      "Fixture (1 face hidden in this view)",
      "External load",
      "Selected faces",
    ])
  })

  it("exports a self-contained report with the verdict, images and who set up what", async () => {
    const path = join(out, "e2e-report.html")
    const result = await ok(session, { cmd: "report.export", path, format: "html" }, maya)
    expect((result.value as { images: string[] }).images).toEqual([
      "setup",
      "vonMises",
      "displacement",
      "safetyFactor",
    ])
    expect(existsSync(path)).toBe(true)
    const html = await readFile(path, "utf8")
    expect(reportText(html)).toContain(summary.verdict.headline)
    expect(html).toContain("Bolt holes")
    expect(html).toContain("Claude")
    expect(html.match(/data:image\/png;base64,/g)?.length).toBe(4)
    expect(html).not.toMatch(/https?:\/\/(?!www\.w3\.org)/)
    // The report's contours are drawn undeformed; captions must not claim otherwise.
    expect(html).not.toContain("on the deformed shape")
  })
})
