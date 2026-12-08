import { rmSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import {
  type EdgeInfo,
  type FaceId,
  type GeometryIndex,
  SelectorSchema,
  decodeOrError,
  FaceIdSchema,
} from "@loadpath/contracts"
import { importGeometry } from "@loadpath/mesher-gmsh"
import { withHandles } from "@loadpath/text"
import { ToolsLive } from "@loadpath/tools"
import { Effect, Result } from "effect"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import {
  type LoadedGeometry,
  drawnFaces,
  edgeName,
  faceName,
  faceNameNear,
  facesPlace,
  featureHandles,
  loadGeometry,
  queryGeometry,
  resolveSelector,
} from "../src"

/*
 * Feature names on real parts, imported from examples/. The robot arm link is a machined part:
 * two bosses with bores, a bolt circle round each, four pockets, R20 blends and chamfered edges.
 * Its holes were "the 10th hole from the left in the plate" and its weakest fillet "the R20 mm
 * fillet at (178.5, −15.49, 0) mm"; people and agents say what the feature is instead.
 */

const ROOT = join(import.meta.dirname, "..", "..", "..")
const PARTS = [
  "robot-arm-link",
  "l-bracket",
  "l-bracket-fillet",
  "hook",
  "plate-with-hole",
  "cantilever",
  "stacked-blocks",
  "thick-cylinder",
] as const
type Part = (typeof PARTS)[number]

const scratch = tempDir("loadpath-names-")
const parts = new Map<Part, LoadedGeometry>()

beforeAll(async () => {
  for (const part of PARTS) {
    const path = `examples/${part}.step`
    const raw = await Effect.runPromise(
      Effect.provide(importGeometry(join(ROOT, path), join(scratch, part)), ToolsLive),
    )
    const source = { kind: "step", path, sha256: part, units: "mm" } as const
    parts.set(part, loadGeometry({ source, ...raw.index }, drawnFaces(raw.tessellation)))
  }
}, 180_000)
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const part = (p: Part): LoadedGeometry => {
  const g = parts.get(p)
  if (g === undefined) throw new Error(`${p} was not imported`)
  return g
}
const link = () => part("robot-arm-link")

/** The one face whose centroid is nearest `at`, of a kind. */
const faceAt = (g: LoadedGeometry, kind: string, at: readonly [number, number, number]) => {
  const near = g.index.faces
    .filter((f) => f.kind === kind)
    .map((f) => ({ f, d: Math.hypot(...f.centroid.map((c, i) => c - (at[i] ?? 0))) }))
    .toSorted((a, b) => a.d - b.d)[0]
  if (near === undefined) throw new Error(`no ${kind} face near ${at.join(", ")}`)
  return near.f
}
const nameAt = (g: LoadedGeometry, kind: string, at: readonly [number, number, number]) =>
  faceName(g.places, faceAt(g, kind, at).id)

const holeAt = (g: LoadedGeometry, x: number, y: number) => {
  const hole = g.features.find(
    (f) =>
      f.kind === "hole" &&
      Math.abs(f.axis.origin[0] - x) < 0.5 &&
      Math.abs(f.axis.origin[1] - y) < 0.5,
  )
  if (hole === undefined) throw new Error(`no hole at ${x}, ${y}`)
  return hole
}

const edgesOf = (g: LoadedGeometry): readonly EdgeInfo[] => g.index.edges

/** Every name the part's faces, edges and features get. */
const everyName = (g: LoadedGeometry): readonly string[] => [
  ...g.index.faces.map((f) => faceName(g.places, f.id)),
  ...edgesOf(g).map((e) => edgeName(g.places, e)),
  ...[...g.places.features.values()].flatMap((w) => [w.full, w.short]),
  ...g.places.groups.map((x) => x.words),
]

const resolve = (g: LoadedGeometry, target: unknown) => {
  const selector = decodeOrError(SelectorSchema, target, {
    what: "selector",
    code: "SelectorInvalid",
  })
  if (Result.isFailure(selector)) throw new Error(selector.failure.message)
  const r = resolveSelector(selector.success, { geometry: g, selections: [] })
  if (Result.isFailure(r)) throw new Error(r.failure.message)
  return r.success
}

const COORDINATES = /\(−?\d[\d.,]*, −?\d|\b[xyz] = −?\d/
const NTH_FROM = /\b\d+(st|nd|rd|th) (hole |boss )?from the (left|right|front|back|lower|upper)\b/
/** An object spelt into words where its name should be. */
const OBJECT = /\[object |undefined|null|NaN/

describe("the robot arm link's features", () => {
  it("groups each bolt circle round the bore it serves", () => {
    expect(link().places.groups.map((g) => g.words)).toEqual(
      expect.arrayContaining([
        "the 8 bolt holes around the large bore",
        "the 6 bolt holes around the small bore",
      ]),
    )
  })

  it("names a bolt hole by its clock position round its bore", () => {
    const g = link()
    // Seen from above, 12 o'clock is +Y: the tip's hole at (200, 14) is at 12.
    expect(g.places.features.get(holeAt(g, 200, 14).name)?.full).toBe(
      "the bolt hole at 12 o'clock around the small bore",
    )
    expect(g.places.features.get(holeAt(g, 18, 7.5).name)?.full).toBe(
      "the bolt hole at 2 o'clock around the large bore",
    )
    expect(nameAt(g, "cylinder", [0, 0, 0])).toBe("the large bore")
    expect(nameAt(g, "cylinder", [200, 0, 0])).toBe("the small bore")
  })

  it("names the fillet where the beam meets a boss by what it joins, not where it is", () => {
    const g = link()
    // The weakest spot of the sample study.
    expect(nameAt(g, "cylinder", [178.5, -15.49, 0])).toBe(
      "the front R20 mm fillet where the beam meets the small boss",
    )
    expect(nameAt(g, "cylinder", [26.9, 18.3, 0])).toBe(
      "the back R20 mm fillet where the beam meets the large boss",
    )
    expect(nameAt(g, "torus", [0, 0, 5.7])).toBe(
      "the upper fillet where the beam meets the large boss",
    )
  })

  it("names the bosses, the beam between them and each pocket from its nearest boss", () => {
    const g = link()
    expect(nameAt(g, "plane", [0, 0, 8.5])).toBe("the top of the large boss")
    expect(nameAt(g, "plane", [99.8, 0, 5])).toBe("the top of the beam")
    expect(nameAt(g, "plane", [102.8, -15.2, 0])).toBe("the −Y side of the beam")
    expect(nameAt(g, "plane", [45.3, -1.8, 0])).toBe(
      "the floor of the pocket next to the large boss",
    )
    expect(nameAt(g, "plane", [118.1, -3.2, 0])).toBe(
      "the floor of the 2nd pocket from the small boss",
    )
    expect(g.places.groups.filter((x) => x.handle.startsWith("pocket"))).toHaveLength(4)
    expect(nameAt(g, "cone", [0, 0, 7.9])).toBe("the chamfer around the top of the large boss")
  })

  it("names the mesh check's edge by the bolt hole and the boss it is on", () => {
    const g = link()
    const hole = holeAt(g, 200, 14)
    const under = g.index.edges.find(
      (e) =>
        e.faces.some((f) => hole.faces.includes(f)) &&
        e.faces.some((f) => faceName(g.places, f) === "the underside of the small boss"),
    )
    if (under === undefined) throw new Error("no edge under the hole")
    expect(edgeName(g.places, under)).toBe(
      "the edge of the bolt hole at 12 o'clock around the small bore on the underside of the small boss",
    )
  })

  it("says a point next to a bolt hole by that hole", () => {
    const g = link()
    const top = faceAt(g, "plane", [0, 0, 8.5])
    expect(faceNameNear(g.places, top.id, [18, 10.5, 8.5], 1)).toBe(
      "the top of the large boss, next to the bolt hole at 2 o'clock around the large bore",
    )
  })
})

describe("selecting a group by its name", () => {
  it("resolves a bolt circle's handle to each of its holes", () => {
    const g = link()
    const bolts = g.places.groups.find((x) => x.words === "the 8 bolt holes around the large bore")
    if (bolts === undefined) throw new Error("no root bolt circle")
    const members = resolve(g, bolts.handle)
    expect(members).toHaveLength(8)
    expect(members.every((m) => /^hole\d+$/.test(m.label))).toBe(true)
    expect(resolve(g, `${bolts.handle}[0]`)).toHaveLength(1)
    const faces = members.flatMap((m) => m.faces.map((f) => f.id))
    expect(facesPlace(g.places, faces)).toBe("the 8 bolt holes around the large bore")
  })

  it("resolves a pocket's handle to all its faces", () => {
    const g = link()
    const pocket = g.places.groups.find((x) => x.words === "the pocket next to the small boss")
    if (pocket === undefined) throw new Error("no pocket next to the small boss")
    const [member] = resolve(g, pocket.handle)
    expect(member?.faces.length).toBeGreaterThan(10)
    expect(facesPlace(g.places, member?.faces.map((f) => f.id) ?? [])).toBe(
      "the pocket next to the small boss",
    )
  })

  it("lists groups with their words when an agent asks what there is", () => {
    const g = link()
    const r = queryGeometry(undefined, { geometry: g, selections: [] })
    if (Result.isFailure(r)) throw new Error(r.failure.message)
    expect(r.success.matches).toContainEqual(
      expect.objectContaining({
        kind: "pattern",
        words: "the 6 bolt holes around the small bore",
      }),
    )
    expect(r.success.matches).toContainEqual(
      expect.objectContaining({ name: "hole5", words: "the large bore" }),
    )
  })

  it("gives agents each group's handle after its words", () => {
    const g = link()
    const handles = featureHandles({
      faces: g.index.faces,
      features: g.features,
      bbox: { min: [-30, -30, -8.5], max: [224, 30, 8.5] },
      sha256: "robot-arm-link",
    })
    const bolts = g.places.groups.find((x) => x.words === "the 6 bolt holes around the small bore")
    expect(withHandles("Held at the 6 bolt holes around the small bore.", handles)).toBe(
      `Held at the 6 bolt holes around the small bore (${bolts?.handle}).`,
    )
  })
})

describe("names hold", () => {
  it("never say the same words for two features or groups", () => {
    for (const p of PARTS) {
      const g = part(p)
      const said = [
        ...[...g.places.features.values()].map((w) => w.full),
        ...g.places.groups.map((x) => x.words),
      ]
      expect(
        said.filter((w, i) => said.indexOf(w) !== i),
        p,
      ).toEqual([])
    }
  })

  it("stay the same when a re-import numbers the faces differently", () => {
    const g = link()
    const offset = 500
    const renumber = (id: FaceId) => FaceIdSchema.make(`f${Number(id.slice(1)) + offset}`)
    const index: GeometryIndex = {
      ...g.index,
      faces: g.index.faces.toReversed().map((f) => ({
        ...f,
        id: renumber(f.id),
        adjacent: f.adjacent.toReversed().map(renumber),
      })),
      edges: g.index.edges.map((e) => ({ ...e, faces: e.faces.map(renumber) })),
    }
    const again = loadGeometry(index)
    for (const f of g.index.faces)
      expect(faceName(again.places, renumber(f.id)), f.fingerprint).toBe(faceName(g.places, f.id))
    expect(again.places.groups.map((x) => [x.handle, x.words])).toEqual(
      g.places.groups.map((x) => [x.handle, x.words]),
    )
  })

  // The guard: where a feature has a name, no text says coordinates instead, and a part whose
  // holes form a pattern never counts holes "from the left".
  it("never fall back to coordinates or counting on a part whose features are recognised", () => {
    const g = link()
    const said = everyName(g)
    expect(said.filter((w) => COORDINATES.test(w))).toEqual([])
    expect(said.filter((w) => NTH_FROM.test(w))).toEqual([])
  })

  it("never spell an object, undefined or NaN into a name on any example", () => {
    for (const p of PARTS) {
      const bad = everyName(part(p)).filter((w) => OBJECT.test(w))
      expect(bad, p).toEqual([])
    }
  })

  it("say a chamfer once, by the most specific face it breaks", () => {
    const g = link()
    const chamfers = g.index.faces
      .map((f) => faceName(g.places, f.id))
      .filter((w) => w.includes("chamfer"))
    expect(chamfers).toContain(
      "the upper chamfer along the front R20 mm fillet where the beam meets the small boss",
    )
    expect(chamfers.filter((w) => w.includes(" fillet ") && w.includes(", "))).toEqual([])
  })

  it("never say coordinates for a face of a hole, boss, pattern or pocket on any example", () => {
    for (const p of PARTS) {
      const g = part(p)
      const owned = new Set([
        ...g.features.filter((f) => f.kind !== "planar").flatMap((f) => f.faces),
        ...g.places.groups.flatMap((x) => x.members.flatMap((m) => m.faces)),
      ])
      for (const id of owned) expect(faceName(g.places, id), `${p} ${id}`).not.toMatch(COORDINATES)
    }
  })

  it("keep the names of plain parts", () => {
    const n = (p: Part, kind: string, at: readonly [number, number, number]) =>
      nameAt(part(p), kind, at)
    expect(n("l-bracket-fillet", "cylinder", [30, 6.8, 6.8])).toBe(
      "the R5 mm fillet where the base meets the wall",
    )
    expect(n("l-bracket", "cylinder", [15, 25, 2.5])).toBe("the bore of the left hole in the base")
    expect(n("hook", "cylinder", [15, 33.9, 7.1])).toBe(
      "the R3 mm fillet where the +Y wall meets the base",
    )
    expect(n("plate-with-hole", "plane", [0, 0, 5])).toBe("the top of the plate")
    expect(part("l-bracket").places.groups).toEqual([])
  })
})
