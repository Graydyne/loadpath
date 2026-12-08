import { afterEach, describe, expect, it } from "vitest"
import { formatNumber, type Author, type FaceId, type FaceInfo } from "@loadpath/contracts"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { SERVER_CAPABILITIES } from "../src/client/ws-client"
import { orbitAt, type Orbit } from "../src/lib/camera-focus"
import { commandById, matchShortcut, type Ctx } from "../src/lib/commands"
import { facesLook, nearestStandardDir, normalToDir } from "../src/lib/normal-to"
import { selectionLine } from "../src/lib/selection-line"
import { faceInfoMap } from "../src/lib/study-view"
import { pushView, popView, VIEW_HISTORY_LIMIT } from "../src/lib/view-history"
import { contextMenuItems, selectOtherItems, type MenuActions } from "../src/lib/view-menu-items"
import { facesAlong, type PickTable } from "../src/components/viewport/face-picks"
import type { StudySnapshot } from "../src/protocol"
import { attachClient, refresh } from "../src/state/session-store"
import { useUi, type ViewAsk } from "../src/state/ui-store"
import { applyViewEvent, syncViewer } from "../src/state/viewer-sync"

/*
 * The viewport's SolidWorks must-haves: the right-click menu, Select Other, Normal To, Previous
 * View and the selection line. Each is tested where it meets the rest of the app: the commands,
 * the menu rows, the camera's asks and what an agent's view.focus does.
 */

type V3 = readonly [number, number, number]
const you: Author = { kind: "human", name: "You" }
const claude: Author = { kind: "agent", name: "Claude" }

async function bracket(): Promise<StudySnapshot> {
  const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
  expect((await c.execute({ cmd: "geometry.import", path: "l-bracket.step" }, you)).ok).toBe(true)
  const r = await c.snapshot()
  if (!r.ok) throw new Error(r.error.message)
  c.close()
  return r.snapshot
}

const ctxWith = (snap: StudySnapshot, ui: Partial<Ctx["ui"]>): Ctx => ({
  snap,
  job: null,
  ui: { mode: { kind: "idle" }, selection: [], pick: [], ...ui } as Ctx["ui"],
  capabilities: SERVER_CAPABILITIES,
  tabs: null,
  exec: () => Promise.reject(new Error("no session")),
  run: () => Promise.reject(new Error("no session")),
  toast: () => undefined,
  app: {
    openFile: () => undefined,
    navigate: () => undefined,
    playAgentDemo: () => undefined,
    openViewMenu: () => undefined,
    closeTab: () => undefined,
  },
})

const facesOf = (snap: StudySnapshot) => [...faceInfoMap(snap).values()]
const flat = (snap: StudySnapshot, normal: V3) => {
  const f = facesOf(snap).find(
    (x): x is Extract<FaceInfo, { kind: "plane" }> =>
      x.kind === "plane" && x.normal.every((n, i) => Math.abs(n - (normal[i] ?? 0)) < 1e-6),
  )
  if (f === undefined) throw new Error(`no flat face facing ${normal.join(",")}`)
  return f
}

const orbit = (dir: V3): Orbit => ({ dir, target: [0, 0, 0], zoom: 1 })

describe("Normal To", () => {
  it("looks along a flat face's outward normal, and from the other side when pressed again", async () => {
    const snap = await bracket()
    const top = flat(snap, [0, 0, 1])
    const look = facesLook(faceInfoMap(snap), [top.id])
    expect(look?.normal).toEqual([0, 0, 1])
    expect(look?.at).toEqual(top.centroid)
    expect(normalToDir(orbit([0.6, -0.6, 0.53]), [0, 0, 1])).toEqual([0, 0, 1])
    // Already square on: SolidWorks turns to the back of the face.
    expect(normalToDir(orbit([0, 0, 1]), [0, 0, 1])).toEqual([-0, -0, -1])
  })

  it("looks down a hole's axis", async () => {
    const snap = await bracket()
    const hole = facesOf(snap).find((f) => f.kind === "cylinder")
    if (hole?.kind !== "cylinder") throw new Error("the bracket has holes")
    const n = facesLook(faceInfoMap(snap), [hole.id])?.normal
    const a = hole.axis.direction
    expect(
      Math.abs((n?.[0] ?? 0) * a[0] + (n?.[1] ?? 0) * a[1] + (n?.[2] ?? 0) * a[2]),
    ).toBeCloseTo(1)
  })

  it("squares the view up to the nearest standard view with nothing selected", () => {
    expect(nearestStandardDir([0.2, -0.9, 0.3])).toEqual([0, -1, 0])
  })

  it("asks the camera for the selection's normal, and leaves the selection alone", async () => {
    const snap = await bracket()
    const top = flat(snap, [0, 0, 1])
    const asks: ViewAsk[] = []
    const ctx = ctxWith(snap, { selection: [top.id], askView: (a: ViewAsk) => asks.push(a) })
    commandById("view.normal").run(ctx)
    expect(asks).toEqual([{ kind: "normal", normal: [0, 0, 1], at: top.centroid }])
    expect(ctx.ui.selection).toEqual([top.id])
  })
})

describe("turning the camera", () => {
  it("turns along a great circle, even to the opposite side", () => {
    for (const [a, b] of [
      [
        [0, 0, 1],
        [0, 0, -1],
      ],
      [
        [1, 0, 0],
        [0, 1, 0],
      ],
    ] as const)
      for (const t of [0, 0.25, 0.5, 0.75, 1]) {
        const d = orbitAt(orbit(a), orbit(b), t).dir
        expect(Math.hypot(...d)).toBeCloseTo(1, 6)
      }
    expect(orbitAt(orbit([0, 0, 1]), orbit([0, 0, -1]), 1).dir[2]).toBeCloseTo(-1, 6)
  })
})

describe("Previous View", () => {
  it("steps back through the last ten views, newest first", () => {
    let past: readonly Orbit[] = []
    for (let i = 0; i < 14; i++) past = pushView(past, orbit([Math.cos(i), Math.sin(i), 0]))
    expect(past).toHaveLength(VIEW_HISTORY_LIMIT)
    const back = popView(past)
    expect(back?.to.dir[0]).toBeCloseTo(Math.cos(13))
    expect(back?.past).toHaveLength(VIEW_HISTORY_LIMIT - 1)
    expect(popView([])).toBeNull()
  })

  it("keeps one entry for a view that did not change", () => {
    const v = orbit([0, 0, 1])
    expect(pushView(pushView([], v), { ...v })).toHaveLength(1)
  })

  it("is Ctrl+Shift+Z off a Mac, where Ctrl+Y redoes; Normal To is 8; Shift+F10 opens the menu", () => {
    const press = (key: string, mods: { mod?: boolean; shift?: boolean } = {}) =>
      ({
        key,
        code: "",
        metaKey: false,
        ctrlKey: mods.mod ?? false,
        shiftKey: mods.shift ?? false,
        altKey: false,
      }) as KeyboardEvent
    expect(
      matchShortcut(press("z", { mod: true, shift: true }), { platform: "other", host: "browser" })
        ?.id,
    ).toBe("view.previous")
    expect(
      matchShortcut(press("z", { mod: true, shift: true }), { platform: "mac", host: "browser" })
        ?.id,
    ).toBe("edit.redo")
    expect(matchShortcut(press("8"), { platform: "other", host: "browser" })?.id).toBe(
      "view.normal",
    )
    expect(
      matchShortcut(press("F10", { shift: true }), { platform: "mac", host: "browser" })?.id,
    ).toBe("view.menu")
  })
})

describe("an agent's view.focus", () => {
  let stop: (() => void) | null = null
  afterEach(() => stop?.())

  it("turns straight at the faces with look normal, and goes back with previous", async () => {
    const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
    attachClient(c)
    stop = syncViewer(c)
    await refresh()
    expect((await c.execute({ cmd: "geometry.import", path: "l-bracket.step" }, you)).ok).toBe(true)
    await refresh()
    const snap = (await c.snapshot()) as { ok: true; snapshot: StudySnapshot }
    const top = flat(snap.snapshot, [0, 0, 1])
    applyViewEvent({
      type: "view.focus",
      author: claude,
      at: top.centroid,
      camera: true,
      normal: [top.id],
    } as never)
    expect(useUi.getState().viewAsk?.ask).toEqual({
      kind: "normal",
      normal: [0, 0, 1],
      at: top.centroid,
    })
    applyViewEvent({ type: "view.turn", author: claude, view: "previous", camera: true } as never)
    expect(useUi.getState().viewAsk?.ask).toEqual({ kind: "previous" })
    c.close()
  })
})

describe("the right-click menu", () => {
  const acts = (log: string[]): MenuActions => ({
    fresh: () => {
      throw new Error("not run")
    },
    select: (faces) => log.push(`select ${faces.join(",")}`),
    selectOther: () => log.push("select other"),
    xray: (f) => log.push(`xray ${f ?? "none"}`),
  })

  it("offers fixtures, loads, the view and a note over a face, in words", async () => {
    const snap = await bracket()
    const [a, b] = facesOf(snap)
    if (a === undefined || b === undefined) throw new Error("faces")
    const items = contextMenuItems(ctxWith(snap, {}), [a.id, b.id], acts([]))
    const labels = items.map((i) => i.label)
    expect(labels).toEqual([
      "Add fixture here",
      "Add external load here",
      "Select other",
      "Normal to",
      "Zoom to selection",
      "Previous view",
      "Add note here",
    ])
    expect(items[0]?.submenu?.map((i) => i.label)).toEqual([
      "Fixed Geometry",
      "Roller/Slider",
      "Fixed Hinge",
    ])
    expect(items[1]?.submenu?.map((i) => i.label)).toContain("Bearing Load")
    for (const l of labels) expect(l).not.toMatch(/face\.|hole\d/)
  })

  it("offers Select Other only when faces lie behind the one under the pointer", async () => {
    const snap = await bracket()
    const [a] = facesOf(snap)
    if (a === undefined) throw new Error("faces")
    const labels = contextMenuItems(ctxWith(snap, {}), [a.id], acts([])).map((i) => i.label)
    expect(labels).not.toContain("Select other")
  })

  it("offers the view over empty space", async () => {
    const snap = await bracket()
    const labels = contextMenuItems(ctxWith(snap, {}), [], acts([])).map((i) => i.label)
    expect(labels).toEqual([commandById("view.fit").label, "Normal to", "Previous view"])
  })

  it("lists every face under the pointer in words, previews each, and selects the one chosen", async () => {
    const snap = await bracket()
    const faces = facesOf(snap)
      .slice(0, 3)
      .map((f) => f.id)
    const log: string[] = []
    const rows = selectOtherItems(ctxWith(snap, {}), faces, acts(log))
    expect(rows).toHaveLength(3)
    expect(new Set(rows.map((r) => r.label)).size).toBe(3)
    for (const r of rows) expect(r.label).not.toMatch(/^face\./)
    rows[1]?.onPreview?.(true)
    rows[1]?.onPreview?.(false)
    rows[1]?.onSelect()
    expect(log).toEqual([`xray ${faces[1]}`, "xray none", `select ${faces[1]}`])
  })
})

describe("Select Other's picking", () => {
  const table = (clip: PickTable["clip"]): PickTable => ({
    triangleFace: [0, 0, 1, 2],
    faceIds: ["face.near", "face.mid", "face.far"],
    sourceVertex: [0, 1, 2],
    positions: Float32Array.of(0, 0, 10, 0, 0, 5, 0, 0, -5),
    clip,
  })

  it("names each face the ray crosses once, nearest first", () => {
    const hits = [0, 1, 2, 3].map((t) => ({ faceIndex: t, face: { a: Math.min(t, 2) } }))
    expect(facesAlong(hits, table(null))).toEqual(["face.near", "face.mid", "face.far"])
  })

  it("skips what a section has cut away", () => {
    const hits = [0, 2, 3].map((t, i) => ({ faceIndex: t, face: { a: i } }))
    // Keep z below 0: the near and middle faces are cut away.
    const clip = { normal: [0, 0, 1], offset: 0 } as unknown as PickTable["clip"]
    expect(facesAlong(hits, table(clip))).toEqual(["face.far"])
  })
})

describe("the selection line", () => {
  it("says what is selected and its area, in words", async () => {
    const snap = await bracket()
    const top = flat(snap, [0, 0, 1])
    const line = selectionLine(snap, [top.id])
    expect(line).toMatch(/^Selected: .+, [\d.,]+ mm²$/)
    expect(line).not.toContain(top.id)
    expect(selectionLine(snap, [])).toBeNull()
  })

  it("names several faces once each and adds their areas", async () => {
    const snap = await bracket()
    const info = faceInfoMap(snap)
    const [a, b] = facesOf(snap)
    if (a === undefined || b === undefined) throw new Error("faces")
    const sum = (info.get(a.id)?.area ?? 0) + (info.get(b.id)?.area ?? 0)
    const line = selectionLine(snap, [a.id, b.id] as FaceId[])
    expect(line).toContain(" and ")
    expect(line?.endsWith(`, ${formatNumber(sum, 3)} mm²`)).toBe(true)
  })
})
