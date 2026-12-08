import { readFileSync } from "node:fs"
import { join } from "node:path"
import { inflateSync } from "node:zlib"
import {
  type RenderResult,
  type StaticSummary,
  type SessionEvent,
  formatVector,
} from "@loadpath/contracts"
import { hiddenFrom } from "@loadpath/viewport"
import { viewBasis } from "@loadpath/viewport/headless"
import { featureHandles } from "@loadpath/server"
import { type FeatureHandle, withHandles } from "@loadpath/text"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { connect, example, type Harness } from "./harness.ts"

/*
 * The L-bracket demo: bolted through the two base holes, 500 N down on the upright's hole, target
 * safety factor 2. A real run put the "Max" callout by the upright hole while the verdict said the
 * part is weakest under the base by hole1. Where the part is weakest is one value in the summary
 * (`peaks.governing`), and the verdict, the callouts, the MCP replies and the report all say it.
 */

let h: Harness
let summary: StaticSummary
/** What study_check said before any support or load: the advisors' targets. */
let firstCheck: unknown
const runEvents: SessionEvent[] = []

beforeAll(async () => {
  // Bridged to the app: the view tools are listed only then.
  h = await connect({ app: true })
  await h.call("geometry_import", { path: example("l-bracket") })
  firstCheck = (await h.call("study_check", { format: "json" })).structured
  h.session.subscribe((e) => {
    if (e.type.startsWith("run.")) runEvents.push(e)
  })
  await h.call("study_apply", {
    commands: [
      {
        cmd: "selection.name",
        name: "holes.mount",
        target: { query: { kind: "hole", normal: "+Z" } },
      },
      { cmd: "material.assign", material: "al-6061-t6" },
      { cmd: "support.add", kind: "fixed", target: "holes.mount[*]", name: "Bolt holes" },
      { cmd: "load.add", kind: "bearing", target: "hole2", value: "500 N", direction: "-Z" },
      { cmd: "study.set", targetSafetyFactor: 2 },
      { cmd: "mesh.set", size: "3 mm" },
    ],
  })
  await h.call("study_run")
  const r = await h.session.execute({ cmd: "results.summary" }, { kind: "human", name: "Maya" })
  if (!r.ok) throw new Error(r.error.message)
  summary = r.value as StaticSummary
}, 300_000)

afterAll(async () => h.close())

/** Whether every skin triangle at `at` is seen edge-on from `toward`. */
const edgeOn = (
  part: { readonly positions: Float32Array; readonly indices: Uint32Array },
  at: readonly number[],
  toward: readonly number[],
): boolean => {
  const vertex = (i: number) => [0, 1, 2].map((k) => part.positions[3 * i + k] ?? 0)
  const near = (v: number[]) => Math.hypot(...v.map((x, k) => x - (at[k] ?? 0))) < 1e-3
  const len = Math.hypot(...toward)
  let any = false
  for (let t = 0; t + 2 < part.indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => vertex(part.indices[t + k] ?? 0))
    if (a === undefined || b === undefined || c === undefined || ![a, b, c].some(near)) continue
    const e1 = b.map((x, k) => x - (a[k] ?? 0))
    const e2 = c.map((x, k) => x - (a[k] ?? 0))
    const n = [0, 1, 2].map(
      (k) =>
        (e1[(k + 1) % 3] ?? 0) * (e2[(k + 2) % 3] ?? 0) -
        (e1[(k + 2) % 3] ?? 0) * (e2[(k + 1) % 3] ?? 0),
    )
    const cos = n.reduce((sum, x, k) => sum + x * (toward[k] ?? 0), 0) / (Math.hypot(...n) * len)
    if (Math.abs(cos) > 1e-3) return false
    any = true
  }
  return any
}

/** A place as agent text says it: the session's words with each feature's handle. */
const forAgent = async (words: string): Promise<string> => {
  const snap = await h.session.snapshot()
  return snap.geometry.status === "loaded"
    ? withHandles(words, featureHandles(snap.geometry))
    : words
}

const governing = () => {
  const g = summary.peaks.governing
  if (g === null) throw new Error("the run has no governing point")
  return g
}

const render = async (field: string, view: string): Promise<RenderResult> => {
  const r = await h.session.execute(
    { cmd: "results.render", field, view, width: 400, height: 300 },
    { kind: "human", name: "Maya" },
  )
  if (!r.ok) throw new Error(r.error.message)
  return r.value as RenderResult
}

/** The top-left pixel of an RGB PNG: on row 0 every filter leaves the first pixel as is. */
const firstPixel = (png: Buffer): number[] => {
  const chunks: Buffer[] = []
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at)
    if (png.toString("ascii", at + 4, at + 8) === "IDAT")
      chunks.push(png.subarray(at + 8, at + 8 + length))
    at += 12 + length
  }
  const raw = inflateSync(Buffer.concat(chunks))
  return [raw[1] ?? 0, raw[2] ?? 0, raw[3] ?? 0]
}

/** The top-left pixel of a small stress render in `theme`. */
const cornerOf = async (theme: "light" | "dark") => {
  const r = await h.session.execute(
    { cmd: "results.render", field: "vonMises", theme, width: 200, height: 150 },
    { kind: "human", name: "Maya" },
  )
  if (!r.ok) throw new Error(r.error.message)
  return firstPixel(Buffer.from((r.value as RenderResult).base64, "base64"))
}

/** Where a render puts its `label` extreme: the callout's point, or "hidden" for a note. */
const placed = (image: RenderResult, label: "Max" | "Min") => {
  const callout = image.annotations.callouts.find((c) => c.text.startsWith(`${label} `))
  if (callout !== undefined) return callout.at
  const note = image.annotations.notes.find((n) => n.startsWith(`${label} `))
  if (note?.endsWith("hidden in this view")) return "hidden"
  throw new Error(`no ${label} on the ${image.field} render`)
}

describe("the governing point of the L-bracket", () => {
  it("is where the verdict says the part is weakest", () => {
    const g = governing()
    expect(g.faces.length).toBeGreaterThan(0)
    expect(summary.verdict.detail).toContain(`Weakest at ${g.region}`)
  })

  it("is never named after a singular edge the results leave out", () => {
    // The trusted peak sits outside every excluded zone, so it cannot be "the edge of" one.
    const excluded = summary.singularities.map((s) => s.region)
    expect(excluded.length).toBeGreaterThan(0)
    expect(excluded).not.toContain(governing().region)
  })

  it("is the one place the MCP summary names for both the peak stress and the safety factor", async () => {
    const g = governing()
    const text = (await h.call("results_summary")).text
    const region = await forAgent(g.region)
    const where = `at ${region} ${formatVector(g.at)}`
    const line = (start: string) => text.split("\n").find((l) => l.startsWith(start)) ?? ""
    expect(line("  von Mises")).toContain(where)
    expect(line("  safety factor")).toContain(where)
    expect(line("Detail:")).toContain(region)
  })

  it("anchors the stress Max and the safety factor Min callouts on it, or hides both", async () => {
    const g = governing()
    const size = summary.mesh.size
    for (const view of ["iso", "-Z", "+Z", "-Y"]) {
      const max = placed(await render("vonMises", view), "Max")
      const min = placed(await render("safetyFactor", view), "Min")
      expect(min, view).toEqual(max)
      if (max !== "hidden")
        expect(Math.hypot(...max.map((x, i) => x - (g.at[i] ?? 0))), view).toBeLessThan(size)
    }
  }, 120_000)

  it("is hidden from the app's view exactly when the rendered picture says it is hidden", async () => {
    // The app has no depth buffer: it asks hiddenFrom, and must agree with the headless renderer.
    const skin = h.session.snapshot().results?.skin
    if (skin === undefined || skin === null) throw new Error("no result skin")
    const bytes = (id: string) => {
      const blob = h.session.blob(id)
      if (blob === undefined) throw new Error(`no blob ${id}`)
      return blob.data.buffer.slice(
        blob.data.byteOffset,
        blob.data.byteOffset + blob.data.byteLength,
      )
    }
    const part = {
      positions: new Float32Array(bytes(skin.positions)),
      indices: new Uint32Array(bytes(skin.indices)),
    }
    const g = governing()
    const seen: Record<string, boolean> = {}
    for (const view of ["iso", "-Z", "+Z", "-Y"] as const) {
      const toward = viewBasis(view).toward
      // A point on a face seen edge-on is on the silhouette: hidden or not is a tie (a camera a
      // hair to either side decides it), and the depth buffer and the ray may break it apart.
      if (edgeOn(part, g.at, toward)) continue
      const hidden = placed(await render("vonMises", view), "Max") === "hidden"
      expect(hiddenFrom(part, g.at, toward), view).toBe(hidden)
      seen[view] = hidden
    }
    // The demo's weakest spot is by hole1, behind the upright: hidden from the default view (where
    // the app once drew its Max leader through the part), seen from another.
    expect(seen.iso).toBe(true)
    expect(Object.values(seen)).toContain(false)
  }, 120_000)

  it("is in the middle of a render framed on it, from a view that sees it", async () => {
    // The default iso view hides it (PROBLEMS.md P13): frame "weakest" picks a view that sees the
    // spot and closes in on it, as view_focus "weakest" does in the app.
    const g = governing()
    const r = await h.session.execute(
      { cmd: "results.render", field: "vonMises", frame: "weakest", width: 400, height: 300 },
      { kind: "human", name: "Maya" },
    )
    if (!r.ok) throw new Error(r.error.message)
    const image = r.value as RenderResult
    expect(image.view).not.toBe("iso")
    const max = placed(image, "Max")
    if (max === "hidden") throw new Error("the Max is hidden in the framed render")
    expect(Math.hypot(...max.map((x, i) => x - (g.at[i] ?? 0)))).toBeLessThan(summary.mesh.size)
    // A view asked for is kept, even when it hides the spot.
    const asked = await h.session.execute(
      { cmd: "results.render", field: "vonMises", frame: "weakest", view: "-Y" },
      { kind: "human", name: "Maya" },
    )
    expect(asked.ok && (asked.value as RenderResult).view).toBe("-Y")
  }, 120_000)

  it("draws on a light background with theme light, as the app's light theme", async () => {
    expect(Math.min(...(await cornerOf("light")))).toBeGreaterThan(200)
    expect(Math.max(...(await cornerOf("dark")))).toBeLessThan(80)
  }, 120_000)

  it("is what the report says for the peak stress and the safety factor", async () => {
    const g = governing()
    const reply = await h.call("report_export", { path: "bracket-report.html" })
    expect(reply.isError).toBe(false)
    const text = readFileSync(join(h.workDir, "bracket-report.html"), "utf8")
      .replace(/<[^>]*>/g, "")
      .replace(/\s+/g, " ")
    expect(text).toContain(`at ${g.region}`)
  })
})

describe("view_focus and view_set on the L-bracket", () => {
  const maya = { kind: "human", name: "Maya" } as const

  it("says nothing moved while no app shows the session", async () => {
    const reply = await h.call("view_focus", { target: "weakest" })
    expect(reply.isError).toBe(false)
    expect(reply.text).toMatch(/^No Loadpath app is showing this session/)
    expect(reply.text).toContain(await forAgent(governing().region))
  })

  it("moves the app's camera to the governing point, the same spot the verdict names", async () => {
    const app = h.session.connect()
    app.viewer({ cameraTouched: false })
    const events: unknown[] = []
    const looks: unknown[] = []
    const stop = h.session.subscribe((e) => {
      if (e.type === "view.focus") events.push(e)
      if (e.type === "command.read" && e.cmd === "view.focus") looks.push(e)
    })
    try {
      const reply = await h.call("view_focus", { target: "weakest", format: "json" })
      const g = governing()
      expect(reply.structured).toEqual({
        at: g.at,
        faces: g.faces,
        place: g.region,
        camera: "moved",
        selection: { faces: [], features: [], item: null },
      })
      // The app points at the spot itself: no face lights up and washes out the contour, and the
      // cursor says the place in the verdict's words (the dry run said "showing you on face.bottom").
      expect(events).toEqual([
        { type: "view.focus", author: expect.anything(), at: g.at, faces: [], camera: true },
      ])
      expect(looks).toEqual([
        {
          type: "command.read",
          cmd: "view.focus",
          author: expect.anything(),
          faces: [],
          at: g.at,
          place: `the weakest spot, ${g.region}`,
        },
      ])
      // "max" is the trusted peak stress: for one material, the same point.
      const max = await h.call("view_focus", { target: "max", format: "json" })
      expect(max.structured).toMatchObject({ at: g.at })
    } finally {
      stop()
      app.close()
    }
  })

  it("leaves the camera to a user who just moved it, and says so", async () => {
    const app = h.session.connect()
    app.viewer({ cameraTouched: true })
    try {
      const reply = await h.call("view_focus", { target: "hole2" })
      expect(reply.text).toMatch(/camera stayed where it was: the user moved it \d+ s ago/)
      const r = await h.session.execute({ cmd: "view.focus", target: "hole2" }, maya)
      expect(r.ok && (r.value as { camera: string }).camera).toBe("held")
    } finally {
      app.close()
    }
  })

  it("turns on the safety factor plot and the animation, as the view menu does", async () => {
    const app = h.session.connect()
    app.viewer({ cameraTouched: false })
    try {
      const reply = await h.call("view_set", { plot: "safetyFactor", animate: true })
      expect(reply.text).toBe(
        "The app now shows the factor of safety plot, the deformation animating.\nSelected in the app: nothing.",
      )
      const bad = await h.call("view_set", {})
      expect(bad.isError).toBe(true)
    } finally {
      app.close()
    }
  })
})

describe("agent parity with the app on the L-bracket", () => {
  it("says who started the run on every run event", () => {
    expect(runEvents.length).toBeGreaterThan(1)
    expect(runEvents.map((e) => ("author" in e ? e.author.kind : "none"))).toEqual(
      runEvents.map(() => "agent"),
    )
    expect(runEvents.at(-1)?.type).toBe("run.finished")
  })

  it("suggests the Fixtures and External Loads Advisors' targets in study_check", () => {
    const list = (firstCheck as { problems: unknown[] }).problems
    const suggested = (code: string) =>
      (list as { code: string; suggestTargets?: string[] }[]).find((p) => p.code === code)
        ?.suggestTargets
    // The bracket's smallest holes take the supports; the hole farthest from them takes the load.
    expect(suggested("NoSupports")).toEqual(["hole1", "hole3"])
    expect(suggested("NoLoads")?.length).toBe(1)
  })

  it("pins a probe marker in the app, at the probed point", async () => {
    const app = h.session.connect()
    app.viewer({ cameraTouched: false })
    const pins: unknown[] = []
    const stop = h.session.subscribe((e) => {
      if (e.type === "probe.pinned") pins.push(e)
    })
    try {
      const g = governing()
      const reply = await h.call("results_probe", { at: [...g.at], pin: true })
      expect(reply.text).toContain("A probe marker now shows it in the user's app.")
      // On the surface, said in the region namer's words: not "inside the part, …".
      expect(reply.text).toContain(`(${await forAgent(g.region)}):`)
      expect(reply.text).not.toContain("inside the part")
      expect(pins).toEqual([{ type: "probe.pinned", author: expect.anything(), at: g.at }])
    } finally {
      stop()
      app.close()
    }
  })

  it("probes the weakest spot by name, as view_focus and selection_set target it", async () => {
    const g = governing()
    const looks: unknown[] = []
    const stop = h.session.subscribe((e) => {
      if (e.type === "command.read" && e.cmd === "results.probe") looks.push(e)
    })
    const named = await h.session.execute(
      { cmd: "results.probe", at: "weakest" },
      { kind: "human", name: "Maya" },
    )
    stop()
    // The cursor names the place, as for view_focus: "probing the weakest spot, the underside…".
    expect(looks).toMatchObject([{ faces: [], at: g.at, place: `the weakest spot, ${g.region}` }])
    const point = await h.session.execute(
      { cmd: "results.probe", at: [...g.at] },
      { kind: "human", name: "Maya" },
    )
    // The same reading; only the cursor's words for where differ.
    expect(named.ok && named.value).toEqual(point.ok && point.value)
    // A point on the underside is on the surface: the dry run's reply said "inside the part".
    if (!named.ok) throw new Error(named.error.message)
    expect((named.value as { region: string }).region).toBe(g.region)
  })

  it("selects faces in the app and turns its camera to a standard view", async () => {
    const app = h.session.connect()
    app.viewer({ cameraTouched: false })
    try {
      const selected = await h.call("selection_set", { target: "hole1" })
      expect(selected.text.split("\n")[0]).toMatch(
        /^Selected the left hole in the base \(hole1\) \(\d+ faces?\) in the user's app\.$/,
      )
      const turned = await h.call("view_focus", { view: "top" })
      expect(turned.text).toBe(
        "The user's camera turned to the top view.\nSelected in the app: nothing.",
      )
    } finally {
      app.close()
    }
  })
})

/** Each place in `text` a feature's words appear without its handle after them. */
const handled = (text: string, handles: readonly FeatureHandle[]) => {
  const missing: string[] = []
  for (const { handle, words } of handles)
    for (const w of words)
      for (const m of text.matchAll(new RegExp(`${w}(?![\\w-])(.{0,${handle.length + 3}})`, "g")))
        if (!(m[1] ?? "").startsWith(` (${handle})`) && !(m[1] ?? "").startsWith(" in the "))
          missing.push(`${w}${m[1] ?? ""}`)
  return missing
}

// People read "the edge of the left hole on the top of the base"; an agent needs "hole1" to act
// on it. Agent replies give both; what the app shows (the session's own values) gives the words.
describe("feature handles in agent text", () => {
  it("say each feature's handle after its words, in every reply that names one", async () => {
    const snap = await h.session.snapshot()
    if (snap.geometry.status !== "loaded") throw new Error("no part")
    const handles = featureHandles(snap.geometry)
    expect(handles.map((x) => x.handle)).toContain("hole1")
    const replies = [
      await h.call("results_summary"),
      await h.call("results_probe", { at: "weakest" }),
      await h.call("view_focus", { target: "hole1" }),
      await h.call("view_focus", { target: "weakest" }),
      await h.call("selection_set", { target: "hole2" }),
    ]
    const said = replies.map((r) => r.text).join("\n")
    // At least one feature is named, so the check below checks something.
    expect(said).toMatch(/ \(hole\d\)/)
    expect(handled(said, handles)).toEqual([])
  })

  it("leave the session's own words, which the app shows, without handles", () => {
    const words = [
      summary.peaks.governing?.region ?? "",
      ...summary.singularities.map((s) => s.region),
      summary.verdict.headline,
    ].join("\n")
    expect(words).not.toMatch(/\((?:hole|boss)\d+\)/)
  })
})
