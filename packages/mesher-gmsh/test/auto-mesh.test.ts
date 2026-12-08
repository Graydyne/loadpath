import { rmSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import {
  type CylinderFace,
  type FaceInfo,
  type PlaneFace,
  fingerprintOf,
} from "@loadpath/contracts"
import { ToolsLive } from "@loadpath/tools"
import { Effect } from "effect"
import { afterAll, describe, expect, it } from "vitest"
import {
  AUTO_ELEMENT_BUDGET,
  type AutoMeshPart,
  autoMesh,
  importGeometry,
  mesh,
} from "../src/index.ts"
import { medianEdgeOn, spanningShare } from "./measure.ts"
import { FaceIdSchema } from "@loadpath/contracts"

const created: string[] = []
const workDir = () => {
  const dir = tempDir("loadpath-auto-mesh-")
  created.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const box = (x: number, y: number, z: number) => ({ min: [0, 0, 0], max: [x, y, z] }) as const

const plane = (id: string, area: number): FaceInfo => {
  const face = {
    kind: "plane",
    id: FaceIdSchema.make(id),
    area,
    centroid: [0, 0, 0],
    normal: [0, 0, 1],
    bbox: box(1, 1, 0),
    adjacent: [],
  } as const satisfies Omit<PlaneFace, "fingerprint">
  return { ...face, fingerprint: fingerprintOf(face) }
}

const cylinder = (id: string, radius: number, length: number, concave = true): FaceInfo => {
  const face = {
    kind: "cylinder",
    id: FaceIdSchema.make(id),
    area: 2 * Math.PI * radius * length,
    centroid: [0, 0, 0],
    axis: { origin: [0, 0, 0], direction: [0, 0, 1] },
    radius,
    concave,
    bbox: box(2 * radius, 2 * radius, length),
    adjacent: [],
  } as const satisfies Omit<CylinderFace, "fingerprint">
  return { ...face, fingerprint: fingerprintOf(face) }
}

/** A 120 x 80 x 10 plate (diagonal / 40 = 3.62 mm) with the given extra faces. */
const plate = (...faces: FaceInfo[]): AutoMeshPart => ({
  bodies: [{ bbox: box(120, 80, 10), volume: 120 * 80 * 10 }],
  faces: [plane("f1", 9600), ...faces],
})
const PLATE_SIZE = Math.hypot(120, 80, 10) / 40

type Vec = readonly [number, number, number]

/** A planar face with its outward normal, spanning the box from `min` to `max`. */
const planeAt = (id: string, normal: Vec, min: Vec, max: Vec): FaceInfo => {
  const span = [0, 1, 2].map((i) => (max[i] ?? 0) - (min[i] ?? 0)).filter((d) => d > 0)
  const face = {
    kind: "plane",
    id: FaceIdSchema.make(id),
    area: (span[0] ?? 0) * (span[1] ?? 0),
    centroid: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2],
    normal,
    bbox: { min, max },
    adjacent: [],
  } as const satisfies Omit<PlaneFace, "fingerprint">
  return { ...face, fingerprint: fingerprintOf(face) }
}

/** A w x d plate, t thick: its bottom (f1) and top (f2) faces. */
const slab = (w: number, d: number, t: number): AutoMeshPart => ({
  bodies: [{ bbox: box(w, d, t), volume: w * d * t }],
  faces: [
    planeAt("f1", [0, 0, -1], [0, 0, 0], [w, d, 0]),
    planeAt("f2", [0, 0, 1], [0, 0, t], [w, d, t]),
  ],
})

describe("autoMesh", () => {
  it("sizes a part from its bounding box when that fits the budget", () => {
    const auto = autoMesh(plate(), "auto")
    expect(auto.globalSize).toBeCloseTo(PLATE_SIZE, 12)
    expect(auto.refinements).toEqual([])
  })

  it("refines a small hole on its own faces instead of shrinking the whole part", () => {
    const auto = autoMesh(plate(cylinder("f2", 0.5, 10)), "auto")
    expect(auto.globalSize).toBeCloseTo(PLATE_SIZE, 12)
    expect(auto.refinements).toEqual([{ by: "faces", faces: ["f2"], size: 0.5 }])
  })

  it("refines holes of radii within an octave together, at the smallest radius", () => {
    // Global 3.62 mm: radii 1.0 and 1.2 fall in [0.9, 1.81), radius 1.9 in [1.81, 3.62).
    const auto = autoMesh(
      plate(cylinder("f2", 1.2, 10), cylinder("f3", 1.9, 10), cylinder("f4", 1.0, 10)),
      "auto",
    )
    expect(auto.refinements).toEqual([
      { by: "faces", faces: ["f2", "f4"], size: 1 },
      { by: "faces", faces: ["f3"], size: 1.9 },
    ])
  })

  it("leaves holes at least as large as the global size to curvature sizing", () => {
    expect(autoMesh(plate(cylinder("f2", 4, 10)), "auto").refinements).toEqual([])
  })

  it("leaves convex rounds, which concentrate no stress, to curvature sizing", () => {
    expect(autoMesh(plate(cylinder("f2", 0.5, 10, false)), "auto").refinements).toEqual([])
  })

  it("refines a part covered in tiny fillets less, never past the budget", () => {
    const fillets = Array.from({ length: 400 }, (_, i) => cylinder(`f${i + 2}`, 0.05, 60))
    const auto = autoMesh(plate(...fillets), "auto")
    expect(auto.globalSize).toBeCloseTo(PLATE_SIZE, 12)
    expect(auto.estimatedElements).toBeLessThanOrEqual(AUTO_ELEMENT_BUDGET)
    const sizes = auto.refinements.map((r) => r.size)
    expect(Math.min(...sizes)).toBeGreaterThan(0.05)
  })

  it("scales the global size with the preset and refines what is smaller than it", () => {
    const part = plate(cylinder("f2", 2.5, 10))
    expect(autoMesh(part, "coarse").globalSize).toBeCloseTo(2 * PLATE_SIZE, 12)
    expect(autoMesh(part, "auto").globalSize).toBeCloseTo(PLATE_SIZE, 12)
    expect(autoMesh(part, "fine").globalSize).toBeCloseTo(PLATE_SIZE / 2, 12)
    expect(autoMesh(part, "auto").refinements.map((r) => r.size)).toEqual([2.5])
    expect(autoMesh(part, "fine").refinements).toEqual([])
  })
})

describe("autoMesh on thin walls", () => {
  it("refines both faces of a wall thinner than two elements to half its thickness", () => {
    // Diagonal / 40 = 7.07 mm: under one element through 5 mm.
    const auto = autoMesh(slab(200, 200, 5), "auto")
    expect(auto.globalSize).toBeCloseTo(Math.hypot(200, 200, 5) / 40, 12)
    expect(auto.refinements).toEqual([{ by: "faces", faces: ["f1", "f2"], size: 2.5 }])
    expect(auto.estimatedElements).toBeLessThanOrEqual(AUTO_ELEMENT_BUDGET)
  })

  it("leaves a wall that already gets two elements through it alone", () => {
    expect(autoMesh(slab(120, 80, 10), "auto").refinements).toEqual([])
  })

  it("does not take the gap between two faces that look at each other for a wall", () => {
    // A 1 mm slot: the faces' outward normals point into the gap, not into material.
    const part: AutoMeshPart = {
      bodies: [{ bbox: box(200, 200, 40), volume: 200 * 200 * 40 }],
      faces: [
        planeAt("f1", [0, 0, 1], [0, 0, 20], [200, 200, 20]),
        planeAt("f2", [0, 0, -1], [0, 0, 21], [200, 200, 21]),
      ],
    }
    expect(autoMesh(part, "auto").refinements).toEqual([])
  })

  it("does not pair parallel faces that do not overlap", () => {
    const part: AutoMeshPart = {
      bodies: [{ bbox: box(300, 100, 5), volume: 300 * 100 * 5 }],
      faces: [
        planeAt("f1", [0, 0, -1], [0, 0, 0], [100, 100, 0]),
        planeAt("f2", [0, 0, 1], [200, 0, 5], [300, 100, 5]),
      ],
    }
    expect(autoMesh(part, "auto").refinements).toEqual([])
  })

  it("refines a huge thin sheet less, never past the budget", () => {
    const auto = autoMesh(slab(2000, 2000, 1), "auto")
    expect(auto.estimatedElements).toBeLessThanOrEqual(AUTO_ELEMENT_BUDGET)
  })
})

/** The plane faces of `index` that the automatic mesh refines, with their sizes. */
const refinedPlanes = (index: AutoMeshPart, auto: ReturnType<typeof autoMesh>) => {
  const planes = new Set(index.faces.flatMap((f) => (f.kind === "plane" ? [f.id] : [])))
  return auto.refinements.flatMap((r) =>
    r.by === "faces"
      ? r.faces.filter((f) => planes.has(f)).map((face) => ({ face, size: r.size }))
      : [],
  )
}

const importPart = async (step: string) =>
  (await Effect.runPromise(importGeometry(step, workDir()).pipe(Effect.provide(ToolsLive)))).index

const REPO = join(import.meta.dirname, "..", "..", "..")

describe("the automatic mesh of a thin plate", () => {
  it("puts at least two quadratic elements through its thickness", async () => {
    // 80 x 60 x 2.5: diagonal / 40 = 2.5 mm, one element through.
    const step = join(import.meta.dirname, "fixtures", "thin-plate.step")
    const dir = workDir()
    const index = await importPart(step)
    const side = (z: number) =>
      index.faces.flatMap((f) =>
        f.kind === "plane" && Math.abs(f.normal[2] - z) < 1e-9 ? [f.id] : [],
      )
    const [bottom, top] = [side(-1), side(1)]
    const auto = autoMesh(index, "auto")
    expect(refinedPlanes(index, auto)).toEqual(
      [...bottom, ...top].toSorted().map((face) => ({ face, size: 1.25 })),
    )
    const { mesh: m, quality } = await Effect.runPromise(
      mesh({ stepPath: step, workDir: dir, ...auto, order: 2 }).pipe(
        Effect.timeout("120 seconds"),
        Effect.provide(ToolsLive),
      ),
    )
    expect(quality.elements).toBeLessThanOrEqual(AUTO_ELEMENT_BUDGET)
    // One element through: most elements touch both faces. Two or more: only the odd sliver.
    expect(spanningShare(m, bottom, top)).toBeLessThan(0.05)
  })

  it("resolves the 5 mm plate of the ss-plate-pressure benchmark", async () => {
    const index = await importPart(
      join(REPO, "benchmarks", "cases", "ss-plate-pressure", "part.step"),
    )
    const auto = autoMesh(index, "auto")
    const largest = index.faces
      .filter((f) => f.kind === "plane" && Math.abs(Math.abs(f.normal[2]) - 1) < 1e-9)
      .toSorted((a, b) => b.area - a.area)
      .slice(0, 2)
      .map((f) => f.id)
    const refined = refinedPlanes(index, auto)
    for (const face of largest)
      expect(refined.find((r) => r.face === face)?.size ?? auto.globalSize).toBeLessThanOrEqual(2.5)
  })

  it("leaves every example but the 5 mm plate with a hole as it was", async () => {
    const thin: Record<string, number> = {}
    for (const name of [
      "cantilever",
      "hook",
      "l-bracket",
      "l-bracket-fillet",
      "plate-with-hole",
      "thick-cylinder",
    ]) {
      const index = await importPart(join(REPO, "examples", `${name}.step`))
      const sizes = refinedPlanes(index, autoMesh(index, "auto")).map((r) => r.size)
      if (sizes.length > 0) thin[name] = Math.max(...sizes)
    }
    expect(thin).toEqual({ "plate-with-hole": 2.5 })
  })
})

describe("the automatic mesh of a part with one tiny hole", () => {
  it("keeps the part's size and refines the hole", async () => {
    const step = join(import.meta.dirname, "fixtures", "tiny-hole.step")
    const dir = workDir()
    const { index } = await Effect.runPromise(
      importGeometry(step, dir).pipe(Effect.provide(ToolsLive)),
    )
    const hole = index.faces.flatMap((f) => (f.kind === "cylinder" ? [f.id] : []))
    const auto = autoMesh(index, "auto")
    // The old rule made it 0.5 mm everywhere: about 4.6 million elements.
    expect(auto.globalSize).toBeCloseTo(PLATE_SIZE, 6)
    expect(auto.refinements).toEqual([{ by: "faces", faces: hole, size: 0.5 }])

    const { mesh: m, quality } = await Effect.runPromise(
      mesh({ stepPath: step, workDir: dir, ...auto, order: 2 }).pipe(
        Effect.timeout("60 seconds"),
        Effect.provide(ToolsLive),
      ),
    )
    expect(quality.elements).toBeLessThan(AUTO_ELEMENT_BUDGET / 3)
    expect(quality.minSICN).toBeGreaterThan(0)
    expect(medianEdgeOn(m, hole)).toBeLessThan(0.6)
  })
})
