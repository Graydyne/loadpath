import { afterEach, describe, expect, it, vi } from "vitest"
import { type Author, staticResultsOf } from "@loadpath/contracts"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { attachClient, exec, refresh, useSession } from "../src/state/session-store"
import { useUi } from "../src/state/ui-store"
import { applyViewEvent, syncViewer } from "../src/state/viewer-sync"

/*
 * An agent shows the user a spot: the app's camera target becomes that spot, as the verdict's
 * "Show weakest spot" does, unless the user has just moved the camera. view.set draws the results
 * the way the agent asks.
 */

const claude: Author = { kind: "agent", name: "Claude" }
const settle = () => new Promise((r) => setTimeout(r, 0))

let stops: (() => void)[] = []
afterEach(() => {
  for (const stop of stops) stop()
  stops = []
})

async function solvedBracket() {
  const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
  attachClient(c)
  stops.push(syncViewer(c))
  await refresh()
  for (const cmd of [
    { cmd: "geometry.import", path: "l-bracket.step" },
    { cmd: "material.assign", material: "al-6061-t6" },
    { cmd: "support.add", kind: "fixed", target: "hole1" },
    { cmd: "load.add", kind: "force", target: "hole3", value: "500 N", direction: "-Z" },
    { cmd: "study.set", targetSafetyFactor: 2 },
  ] as const)
    expect((await exec(cmd)).ok).toBe(true)
  expect((await exec({ cmd: "study.run" })).ok).toBe(true)
  for (let i = 0; i < 5; i++) await settle()
  return c
}

const governing = () => {
  const summary = useSession.getState().snapshot?.results?.summary
  const g = summary === undefined ? null : staticResultsOf(summary)?.peaks.governing
  if (g === null || g === undefined) throw new Error("no governing point")
  return g
}

describe("view.focus in the app", () => {
  it("moves the camera target to the weakest spot", async () => {
    const c = await solvedBracket()
    const before = useUi.getState().focusRequest?.seq ?? 0
    const r = await c.execute({ cmd: "view.focus", target: "weakest" }, claude)
    expect(r).toMatchObject({ ok: true, value: { camera: "moved" } })
    const g = governing()
    expect(useUi.getState().focusRequest).toEqual({ at: g.at, seq: before + 1 })
    c.close()
  })

  it("is the same camera move as the verdict's Show weakest spot", async () => {
    const c = await solvedBracket()
    await c.execute({ cmd: "view.focus", target: "weakest" }, claude)
    const fromAgent = useUi.getState().focusRequest
    useUi.getState().showWeakestSpot(governing())
    const fromButton = useUi.getState().focusRequest
    expect({ ...fromButton, seq: 0 }).toEqual({ ...fromAgent, seq: 0 })
    expect(useUi.getState().plot).toBe("safetyFactor")
    c.close()
  })

  it("leaves the camera to a user who just moved it, and the agent hears so", async () => {
    const c = await solvedBracket()
    useUi.getState().touchCamera()
    const before = useUi.getState().focusRequest
    const r = await c.execute({ cmd: "view.focus", target: "hole1" }, claude)
    expect(r).toMatchObject({ ok: true, value: { camera: "held" } })
    expect(useUi.getState().focusRequest).toEqual(before)
    c.close()
  })
})

describe("view.set in the app", () => {
  it("shows the plot and animates the deformation the agent asks for", async () => {
    const c = await solvedBracket()
    useUi.setState({ plot: null, deformation: "undeformed" })
    const r = await c.execute({ cmd: "view.set", plot: "displacement", animate: true }, claude)
    expect(r).toMatchObject({ ok: true, value: { app: "shown" } })
    expect(useUi.getState()).toMatchObject({ plot: "displacement", deformation: "animating" })
    await c.execute({ cmd: "view.set", plot: null, deformed: false }, claude)
    expect(useUi.getState()).toMatchObject({ plot: null, deformation: "undeformed" })
    c.close()
  })
})

describe("the rest of the app's view, for agents", () => {
  it("turns to a standard view, as the View menu and keys 1 to 7 do", async () => {
    const c = await solvedBracket()
    useUi.setState({ cameraTouchedAt: 0 })
    const seq = useUi.getState().viewRequest.seq
    const r = await c.execute({ cmd: "view.focus", view: "top" }, claude)
    expect(r).toMatchObject({ ok: true, value: { view: "top", camera: "moved" } })
    expect(useUi.getState().viewRequest).toEqual({ view: "top", seq: seq + 1 })
    c.close()
  })

  it("draws the mesh, colour map, bands and edges, and opens the verdict's checks", async () => {
    const c = await solvedBracket()
    useUi.setState({ meshView: false, colormap: "rainbow", banded: false, edges: true })
    useUi.getState().setOpen("verdict", false)
    await c.execute(
      {
        cmd: "view.set",
        meshView: true,
        colormap: "turbo",
        banded: true,
        edges: false,
        verdictDetails: true,
      },
      claude,
    )
    expect(useUi.getState()).toMatchObject({
      meshView: true,
      colormap: "turbo",
      banded: true,
      edges: false,
      verdictOpen: true,
    })
    c.close()
  })

  it("pins a probe marker where the agent probed, on the drawn result, and clears them", async () => {
    const c = await solvedBracket()
    for (let i = 0; i < 20 && useSession.getState().results === null; i++) await settle()
    useUi.getState().clearProbes()
    const g = governing()
    // The in-browser demo cannot probe; the session's pin is tested in session-core. The app's
    // half: the event becomes a marker on the drawn result.
    applyViewEvent({ type: "probe.pinned", author: claude, at: g.at })
    const [probe] = useUi.getState().probes
    expect(probe?.resultKey).toBe(useSession.getState().results?.key)
    // The marker's weights interpolate back to the probed point on the skin.
    const p = useSession.getState().results?.surface.positions ?? new Float32Array()
    const at = [0, 1, 2].map((k) =>
      (probe?.nodes ?? []).reduce(
        (sum, n, i) => sum + (p[n * 3 + k] ?? 0) * (probe?.weights[i] ?? 0),
        0,
      ),
    )
    at.forEach((x, k) => expect(x).toBeCloseTo(g.at[k] ?? 0, 3))
    await c.execute({ cmd: "view.set", probes: [] }, claude)
    expect(useUi.getState().probes).toEqual([])
    c.close()
  })

  it("selects faces in the app, in view.focus's target words", async () => {
    const c = await solvedBracket()
    useUi.getState().setSelection([])
    const r = await c.execute({ cmd: "selection.set", target: "hole1" }, claude)
    expect(r).toMatchObject({ ok: true, value: { app: "shown" } })
    const faces = r.ok ? (r.value as { faces: string[] }).faces : []
    expect(faces.length).toBeGreaterThan(0)
    expect(useUi.getState().selection).toEqual(faces)
    // Faces by name select no tree row.
    expect(useUi.getState().rowRequest).toBeNull()
    c.close()
  })

  // Penpot reveals a layer selected from outside the list; nothing in the tree scrolled, so a row
  // an agent picked could sit out of view in a long study.
  it("selects an item's tree row, and asks for it to be shown, when the target is an item", async () => {
    const c = await solvedBracket()
    const load = useSession.getState().snapshot?.items.find((i) => i.kind === "load")
    expect(load).toBeDefined()
    const r = await c.execute({ cmd: "selection.set", target: load?.id ?? "" }, claude)
    expect(r.ok).toBe(true)
    expect(useUi.getState().rowRequest?.id).toBe(load?.id)
    c.close()
  })
})

// report.export with `show: true`: the app opens its report page on what the agent just wrote.
describe("report.show", () => {
  it("opens the report page", async () => {
    const { registerAppActions } = await import("../src/components/shell/command-context")
    const navigate = vi.fn()
    registerAppActions({ openFile: () => {}, navigate })
    applyViewEvent({ type: "report.show", author: claude, path: "/tmp/r.pdf", format: "pdf" })
    expect(navigate).toHaveBeenCalledWith("/report")
  })
})

// Dry run 4: the cursor said "showing you hole1" (a feature name), and a setup label stayed on
// through the agent's next camera turn.
describe("the agent cursor's words", () => {
  it("say a focused hole or item in the namer's words", async () => {
    const c = await solvedBracket()
    const places: string[] = []
    const stop = c.subscribe((e) => {
      if (e.type === "command.read" && e.place !== undefined) places.push(e.place)
    })
    for (const target of ["hole1", { query: ">Z" }] as const)
      expect((await c.execute({ cmd: "view.focus", target }, claude)).ok).toBe(true)
    const fixture = useSession.getState().snapshot?.items.find((i) => i.kind === "support")
    expect((await c.execute({ cmd: "view.focus", target: fixture?.id ?? "" }, claude)).ok).toBe(
      true,
    )
    stop()
    expect(places).toHaveLength(3)
    for (const p of places) expect(p).not.toMatch(/\bholes?\d|\bfaces?\.|\bf\d+\b|^[<>]/)
    expect(places[0]).toMatch(/^the \w+ hole in the base$/)
    expect(places[2]).toBe(places[0])
    c.close()
  })

  it("move on from a setup step when the agent turns the camera", async () => {
    const c = await solvedBracket()
    expect(
      (await c.execute({ cmd: "support.add", kind: "fixed", target: "hole2" }, claude)).ok,
    ).toBe(true)
    await vi.waitFor(() => expect(useSession.getState().agentFocus?.cmd).toBe("support.add"))
    expect((await c.execute({ cmd: "view.focus", view: "iso" }, claude)).ok).toBe(true)
    await settle()
    expect(useSession.getState().agentFocus).toMatchObject({ cmd: "view.focus", faces: [] })
    expect((await c.execute({ cmd: "view.set", plot: "displacement" }, claude)).ok).toBe(true)
    await settle()
    expect(useSession.getState().agentFocus?.cmd).toBe("view.set")
    c.close()
  })
})
