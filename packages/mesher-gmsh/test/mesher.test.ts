import { readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import { type CylinderFace, type PlaneFace, fingerprintOf, FaceIdSchema } from "@loadpath/contracts"
import { type ToolServices, ToolsLive, resolveTools, toolsLayer } from "@loadpath/tools"
import { Cause, Effect, Exit, type Layer, Option, Schema } from "effect"
import { afterAll, describe, expect, it } from "vitest"
import {
  importGeometry,
  mesh,
  mesherVersions,
  type FaceInfo,
  type GeometryIndexRaw,
  type MesherError,
  type Refinement,
  type Vec3,
  type VolumeMesh,
} from "../src/index.ts"
import { importJob, runHelper } from "../src/helper.ts"
import { ImportResponse } from "../src/schema.ts"

const ROOT = join(import.meta.dirname, "..", "..", "..")
const EXAMPLES = join(ROOT, "examples")
const step = (name: string) => join(EXAMPLES, `${name}.step`)
const created: string[] = []
const workDir = () => {
  const dir = tempDir("loadpath-mesher-")
  created.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
})

type Tools = Layer.Layer<ToolServices>
const run = <A>(effect: Effect.Effect<A, MesherError, ToolServices>, tools: Tools = ToolsLive) =>
  Effect.runPromise(Effect.provide(effect, tools))
const failure = async <A>(
  effect: Effect.Effect<A, MesherError, ToolServices>,
  tools: Tools = ToolsLive,
): Promise<MesherError> => {
  const exit = await Effect.runPromiseExit(Effect.provide(effect, tools))
  if (Exit.isSuccess(exit)) throw new Error("expected a failure")
  const error = Cause.findErrorOption(exit.cause)
  if (Option.isNone(error)) throw new Error(String(exit.cause))
  return error.value
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const midpoint = (a: Vec3, b: Vec3): Vec3 => [
  (a[0] + b[0]) / 2,
  (a[1] + b[1]) / 2,
  (a[2] + b[2]) / 2,
]
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const node = (m: VolumeMesh, i: number): Vec3 => [
  m.nodes[3 * i] ?? NaN,
  m.nodes[3 * i + 1] ?? NaN,
  m.nodes[3 * i + 2] ?? NaN,
]
/** This machine's tools, with the mesher helpers taken from `helpers`. */
const withHelpers = (helpers: string): Tools =>
  toolsLayer({ ...resolveTools(), gmshHelpers: helpers })

const nearest = <F extends FaceInfo>(faces: readonly F[], at: Vec3): F => {
  const found = faces.toSorted(
    (a, b) => Math.hypot(...sub(a.centroid, at)) - Math.hypot(...sub(b.centroid, at)),
  )[0]
  if (found === undefined) throw new Error("no such face")
  return found
}
const planes = (index: GeometryIndexRaw): PlaneFace[] =>
  index.faces.filter((f): f is PlaneFace => f.kind === "plane")
const cylinders = (index: GeometryIndexRaw): CylinderFace[] =>
  index.faces.filter((f): f is CylinderFace => f.kind === "cylinder")
const planeNear = (index: GeometryIndexRaw, at: Vec3) => nearest(planes(index), at)

/** Elements whose first corner lies inside the ball. */
const elementsNear = (m: VolumeMesh, center: Vec3, radius: number) => {
  let n = 0
  for (let e = 0; e < m.elements.length / 10; e++) {
    const c = node(m, m.elements[10 * e] ?? 0)
    if (Math.hypot(...sub(c, center)) < radius) n++
  }
  return n
}

describe("importGeometry", () => {
  it("indexes the L bracket: holes, outward normals, the sharp inside corner", async () => {
    const { index, tessellation } = await run(importGeometry(step("l-bracket"), workDir()))
    expect(index.bodies).toHaveLength(1)
    expect(index.bodies[0]?.volume).toBeCloseTo(18916.84, 1)
    expect(index.faces).toHaveLength(11)

    const holes = cylinders(index)
    expect(holes.map((h) => h.radius).toSorted((a, b) => a - b)).toEqual([3.25, 3.25, 4])
    expect(holes.every((h) => h.concave)).toBe(true)
    const tabHole = holes.find((h) => h.radius === 4)
    expect(tabHole?.axis.direction).toEqual([0, 1, 0])
    expect(tabHole?.axis.origin[0]).toBeCloseTo(30, 6)
    expect(tabHole?.axis.origin[2]).toBeCloseTo(20, 6)

    expect(planeNear(index, [30, 20, 0]).normal).toEqual([0, 0, -1])
    expect(planeNear(index, [30, 22, 5]).normal).toEqual([0, 0, 1])
    expect(planeNear(index, [30, 0, 15]).normal).toEqual([0, -1, 0])

    // Every fingerprint is made in one place, from the face's signature.
    for (const f of index.faces) expect(f.fingerprint).toBe(fingerprintOf(f))
    expect(planeNear(index, [30, 20, 0]).fingerprint).toMatch(
      /^plane\|[0-9.]+\|[-0-9.,]+\|0\.00\|0\.00\|-1\.00$/,
    )

    const sharp = index.edges.filter((e) => e.sharpConcave)
    expect(sharp).toHaveLength(1)
    expect(sharp[0]?.dihedralDeg).toBeCloseTo(270, 3)
    expect(sharp[0]?.length).toBeCloseTo(60, 6)
    expect(index.edges.filter((e) => e.dihedralDeg === 90).length).toBeGreaterThan(10)

    // Tessellation covers each face with outward normals.
    expect(tessellation.map((t) => t.faceId).toSorted()).toEqual(
      index.faces.map((f) => f.id).toSorted(),
    )
    for (const t of tessellation) {
      const info = index.faces.find((f) => f.id === t.faceId)
      let area = 0
      for (let k = 0; k < t.indices.length; k += 3) {
        const corner = (j: number): Vec3 => {
          const v = 3 * (t.indices[k + j] ?? 0)
          return [t.positions[v] ?? 0, t.positions[v + 1] ?? 0, t.positions[v + 2] ?? 0]
        }
        const p = [corner(0), corner(1), corner(2)] as const
        const n = cross(sub(p[1], p[0]), sub(p[2], p[0]))
        area += Math.hypot(...n) / 2
        if (info?.kind === "plane") expect(dot(n, info.normal)).toBeGreaterThan(0)
      }
      expect(area / (info?.area ?? 1)).toBeCloseTo(1, 2)
    }
  })

  it("finds no sharp concave edge once the corner is filleted", async () => {
    const { index } = await run(importGeometry(step("l-bracket-fillet"), workDir()))
    expect(index.edges.some((e) => e.sharpConcave)).toBe(false)
    const fillet = cylinders(index).find((f) => f.radius === 5)
    expect(fillet?.concave).toBe(true)
    expect(fillet?.axis.direction).toEqual([1, 0, 0])
  })

  it("tells a convex outer cylinder from a concave bore", async () => {
    const { index } = await run(importGeometry(step("thick-cylinder"), workDir()))
    expect(
      cylinders(index)
        .map((c) => [c.radius, c.concave] as const)
        .toSorted((a, b) => b[0] - a[0]),
    ).toEqual([
      [100, false],
      [50, true],
    ])
  })

  it("runs the helpers from the folder the Tools name", async () => {
    const helpers = workDir()
    writeFileSync(
      join(helpers, "import_step.py"),
      'import json, sys\njson.dump({"ok": False, "error": {"code": "BadRequest", "message": "override helper ran", "fix": "none"}}, sys.stdout)\n',
    )
    const error = await failure(importGeometry(step("l-bracket"), workDir()), withHelpers(helpers))
    expect(error.message).toBe("override helper ran")
  })

  it("runs this package's own helpers when the Tools name none", async () => {
    const tools = toolsLayer({ ...resolveTools(), gmshHelpers: null })
    const { index } = await run(importGeometry(step("l-bracket"), workDir()), tools)
    expect(index.faces.length).toBeGreaterThan(0)
  })

  it("reports a missing Python as ToolMissing", async () => {
    const tools = toolsLayer({ ...resolveTools(), python: null })
    const error = await failure(importGeometry(step("l-bracket"), workDir()), tools)
    expect(error.code).toBe("ToolMissing")
  })

  it("reports a Python that started and was stopped before printing as a crash, not as missing", async () => {
    // A slow start on a busy machine, then a signal (another program's clean-up, the OS under
    // memory pressure): Python ran, so it is not missing and setup-tools.sh would not help.
    const helpers = workDir()
    writeFileSync(
      join(helpers, "import_step.py"),
      "import os, signal, time\ntime.sleep(0.5)\nos.kill(os.getpid(), signal.SIGTERM)\n",
    )
    const error = await failure(
      runHelper(importJob(0), { stepPath: step("l-bracket"), workDir: workDir() }, ImportResponse),
      withHelpers(helpers),
    )
    expect(error.code).toBe("HelperCrashed")
    expect(error.message).toContain("SIGTERM")
  })

  it("reports a Python that cannot be started as ToolMissing", async () => {
    const tools = toolsLayer({ ...resolveTools(), python: "/no/such/python3" })
    const error = await failure(importGeometry(step("l-bracket"), workDir()), tools)
    expect(error.code).toBe("ToolMissing")
    expect(error.message).toContain("Could not start Python at /no/such/python3")
  })

  it("reports an import that runs out of time as an import problem, not a meshing one", async () => {
    const helpers = workDir()
    writeFileSync(
      join(helpers, "import_step.py"),
      "import sys, time\nprint('stage: reading the STEP file', file=sys.stderr, flush=True)\ntime.sleep(30)\n",
    )
    const error = await failure(
      runHelper(
        { ...importJob(0), timeoutMs: 1000 },
        { stepPath: step("l-bracket"), workDir: workDir() },
        ImportResponse,
      ),
      withHelpers(helpers),
    )
    expect(error.code).toBe("ImportTimeout")
    expect(error.message).toBe(
      "Importing the STEP file did not finish within 1 s; it stopped while reading the STEP file.",
    )
    expect(error.fix).not.toMatch(/mesh size|refinement/i)
    expect(error.details).toBe("stage: reading the STEP file")
  })

  it("blames Loadpath, not the file, when the import runs out of time after reading it", async () => {
    // The NASA CRM read in 4 s and then spent 464 s orienting faces; the old fix text told the
    // user to simplify the part in CAD.
    const helpers = workDir()
    writeFileSync(
      join(helpers, "import_step.py"),
      "import sys, time\nfor s in ('reading the STEP file', 'orienting the faces'):\n    print('stage: ' + s, file=sys.stderr, flush=True)\ntime.sleep(30)\n",
    )
    const error = await failure(
      runHelper(
        { ...importJob(0), timeoutMs: 1000 },
        { stepPath: step("l-bracket"), workDir: workDir() },
        ImportResponse,
      ),
      withHelpers(helpers),
    )
    expect(error.message).toContain("it stopped while orienting the faces")
    expect(error.fix).toMatch(/OpenCASCADE read the file/)
    expect(error.fix).not.toMatch(/tiny or degenerate/)
  })

  it("says OpenCASCADE crashed reading the file when the helper dies there", async () => {
    // NIST FTC-08's AP242 tessellated file kills the helper inside OpenCASCADE's reader; the
    // reply called it a Loadpath bug ("ProtocolError") with no way forward.
    const helpers = workDir()
    writeFileSync(
      join(helpers, "import_step.py"),
      "import os, sys\nprint('stage: reading the STEP file', file=sys.stderr, flush=True)\nos.abort()\n",
    )
    const error = await failure(
      runHelper(importJob(0), { stepPath: step("l-bracket"), workDir: workDir() }, ImportResponse),
      withHelpers(helpers),
    )
    expect(error.code).toBe("GeometryImportFailed")
    expect(error.message).toMatch(/OpenCASCADE crashed while reading the STEP file/)
    expect(error.fix).toMatch(/AP214/)
  })

  it("gives a larger STEP file more time to import", () => {
    expect(importJob(200_000).timeoutMs).toBe(120_000)
    // 25 MB (the NASA CRM): 30 s more for each MB after the first, within the 900 s a mesh gets.
    expect(importJob(25_000_000).timeoutMs).toBe(840_000)
    expect(importJob(100_000_000).timeoutMs).toBe(900_000)
  })

  it("returns a typed error for a missing file", async () => {
    const error = await failure(importGeometry(join(EXAMPLES, "missing.step"), workDir()))
    expect(error.code).toBe("FileNotFound")
    expect(error.fix.length).toBeGreaterThan(0)
  })
})

const Point = Schema.Tuple([Schema.Finite, Schema.Finite, Schema.Finite])
const RecordedPart = Schema.Struct({
  faces: Schema.Array(Schema.String),
  holes: Schema.Array(
    Schema.Struct({ id: Schema.String, radius: Schema.Finite, direction: Point, origin: Point }),
  ),
})
const recorded = Schema.decodeUnknownSync(
  Schema.Struct({ parts: Schema.Record(Schema.String, RecordedPart) }),
)(JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "face-ids.json"), "utf8")))

// Selectors, named sets and the analysis mesh refer to faces by id, so an import change must keep
// every id and every hole. The fixture was recorded with the earlier import; never regenerate it.
describe("face ids", () => {
  it.each(Object.entries(recorded.parts))("are unchanged for %s", async (path, part) => {
    const { index } = await run(importGeometry(join(ROOT, path), workDir()))
    expect(index.faces.map((f) => `${f.id} ${f.kind}`)).toEqual(part.faces)
    const holes = cylinders(index).filter((f) => f.concave)
    expect(holes.map((h) => h.id)).toEqual(part.holes.map((h) => h.id))
    holes.forEach((hole, k) => {
      const want = part.holes[k]
      expect(hole.radius).toBeCloseTo(want?.radius ?? NaN, 5)
      hole.axis.direction.forEach((x, i) => expect(x).toBeCloseTo(want?.direction[i] ?? NaN, 5))
      hole.axis.origin.forEach((x, i) => expect(x).toBeCloseTo(want?.origin[i] ?? NaN, 4))
    })
  })
})

const bracket = async (globalSize: number, refine?: Refinement) => {
  const dir = workDir()
  const { index } = await run(importGeometry(step("l-bracket"), dir))
  const result = await run(
    mesh({
      stepPath: step("l-bracket"),
      workDir: dir,
      globalSize,
      refinements: refine === undefined ? [] : [refine],
      order: 2,
    }),
  )
  return { index, ...result }
}

describe("mesherVersions", () => {
  it("asks the helpers' Gmsh its release and the OpenCASCADE it was built with", async () => {
    const versions = await run(mesherVersions)
    expect(versions.gmsh).toMatch(/^\d+(\.\d+)+$/)
    expect(versions.occ).toMatch(/^\d+(\.\d+)+$/)
  })
})

describe("mesh", () => {
  it("produces valid C3D10 elements with CalculiX numbering and outward skin", async () => {
    const { index, mesh: m, quality, versions } = await bracket(3)
    // The toolchain stamp's Gmsh and OpenCASCADE releases come from the mesher that ran.
    expect(versions.gmsh).toMatch(/^\d+(\.\d+)+$/)
    expect(versions.occ).toMatch(/^\d+(\.\d+)+$/)
    const elementCount = m.elements.length / 10
    expect(quality.elements).toBe(elementCount)
    expect(quality.nodes).toBe(m.nodes.length / 3)
    expect(quality.minSICN).toBeGreaterThan(0.1)
    expect(quality.worst.length).toBe(20)

    // Midside slots 5..10 sit on edges 1-2, 2-3, 3-1, 1-4, 2-4, 3-4; corners give positive volume.
    const edges = [
      [0, 1],
      [1, 2],
      [2, 0],
      [0, 3],
      [1, 3],
      [2, 3],
    ] as const
    let volume = 0
    let minVolume = Infinity
    let worstMidsideOffset = 0
    for (let e = 0; e < elementCount; e++) {
      const n = (k: number) => node(m, m.elements[10 * e + k] ?? 0)
      const signed = dot(cross(sub(n(1), n(0)), sub(n(2), n(0))), sub(n(3), n(0))) / 6
      minVolume = Math.min(minVolume, signed)
      volume += signed
      edges.forEach(([a, b], k) => {
        const offset = Math.hypot(...sub(n(4 + k), midpoint(n(a), n(b))))
        worstMidsideOffset = Math.max(worstMidsideOffset, offset / Math.hypot(...sub(n(a), n(b))))
      })
    }
    expect(minVolume).toBeGreaterThan(0)
    expect(worstMidsideOffset).toBeLessThan(0.25)
    expect(volume / (index.bodies[0]?.volume ?? 1)).toBeCloseTo(1, 2)

    // Divergence theorem over the skin: (1/3) Σ x·n dA = V only if the skin is closed and outward.
    let fluxVolume = 0
    for (let t = 0; t < m.surfaceTriangles.length; t += 6) {
      const corner = (k: number) => node(m, m.surfaceTriangles[t + k] ?? 0)
      const [a, b, c] = [corner(0), corner(1), corner(2)]
      fluxVolume += dot(a, cross(b, c)) / 6
    }
    expect(fluxVolume / volume).toBeCloseTo(1, 2)

    // Element faces of a face point into the element; their nodes are the face's node set.
    const local = [
      [0, 1, 2],
      [0, 3, 1],
      [1, 3, 2],
      [2, 3, 0],
    ] as const
    const bottom = planeNear(index, [30, 20, 0])
    const set = new Set(m.faceNodeSets[bottom.id])
    const pairs = m.faceElementFaces[bottom.id] ?? []
    expect(pairs.length).toBeGreaterThan(0)
    for (const [element, face] of pairs) {
      const corners = (local[face - 1] ?? [0, 0, 0]).map((k) => m.elements[10 * element + k] ?? 0)
      corners.forEach((c) => expect(set.has(c)).toBe(true))
      const [a, b, c] = corners.map((i) => node(m, i))
      if (a === undefined || b === undefined || c === undefined) throw new Error("not a triangle")
      const inward = cross(sub(b, a), sub(c, a))
      expect(dot(inward, [0, 0, 1])).toBeGreaterThan(0)
      expect(Math.abs(a[2]) + Math.abs(b[2]) + Math.abs(c[2])).toBeLessThan(1e-9)
    }
  })

  it("refines near the requested face and is deterministic", async () => {
    const coarse = await bracket(3)
    const tabHole = nearest(cylinders(coarse.index), [30, 2.5, 20])
    const refined = await bracket(3, { by: "faces", faces: [tabHole.id], size: 0.5 })
    const again = await bracket(3, { by: "faces", faces: [tabHole.id], size: 0.5 })
    const holeNodes = (r: typeof coarse) => r.mesh.faceNodeSets[tabHole.id]?.length ?? 0
    expect(holeNodes(refined)).toBeGreaterThan(8 * holeNodes(coarse))
    // Same topology; coordinates may differ in the last bit (curved-node placement).
    expect(again.mesh.elements).toEqual(refined.mesh.elements)
    const drift = again.mesh.nodes.reduce(
      (worst, x, i) => Math.max(worst, Math.abs(x - (refined.mesh.nodes[i] ?? NaN))),
      0,
    )
    expect(drift).toBeLessThan(1e-9)
  })

  it("meshes a refined face at the size it was asked for", async () => {
    const plain = await bracket(2)
    const wall = planeNear(plain.index, [30, 5, 15])
    const refined = await bracket(2, { by: "faces", faces: [wall.id], size: 1 })
    const onFace = new Set(refined.mesh.faceNodeSets[wall.id] ?? [])
    const pairs = [
      [0, 1],
      [1, 2],
      [2, 0],
      [0, 3],
      [1, 3],
      [2, 3],
    ] as const
    const lengths: number[] = []
    const { elements } = refined.mesh
    for (let e = 0; e < elements.length / 10; e++) {
      const corners = [0, 1, 2, 3].map((k) => elements[10 * e + k] ?? 0)
      if (!corners.some((n) => onFace.has(n))) continue
      for (const [a, b] of pairs) {
        const d = sub(node(refined.mesh, corners[a] ?? 0), node(refined.mesh, corners[b] ?? 0))
        lengths.push(Math.sqrt(dot(d, d)))
      }
    }
    const mean = lengths.reduce((s, x) => s + x, 0) / lengths.length
    // Delaunay gives 1.22 mm. HXT gave 1.37 mm, which made local refinement too weak for the
    // singularity check to see a sharp corner's peak grow.
    expect(mean).toBeLessThan(1.3)
  })

  it("rejects unknown faces and non-positive sizes with typed errors", async () => {
    const base = { stepPath: step("cantilever"), workDir: workDir(), order: 2 as const }
    const unknown = await failure(
      mesh({
        ...base,
        globalSize: 5,
        refinements: [{ by: "faces", faces: [FaceIdSchema.make("f999")], size: 1 }],
      }),
    )
    expect(unknown.code).toBe("UnknownFace")
    const negative = await failure(mesh({ ...base, globalSize: -1, refinements: [] }))
    expect(negative.code).toBe("BadRequest")
    const flat = await failure(
      mesh({
        ...base,
        globalSize: 5,
        refinements: [{ by: "around", around: { center: [0, 0, 0], radius: 0 }, size: 1 }],
      }),
    )
    expect(flat.code).toBe("BadRequest")
  })

  it("refines inside a ball and nowhere else", async () => {
    const corner: Vec3 = [30, 5, 5]
    const far: Vec3 = [5, 30, 5]
    const coarse = await bracket(3)
    const refined = await bracket(3, {
      by: "around",
      around: { center: corner, radius: 3 },
      size: 0.5,
    })
    expect(elementsNear(refined.mesh, corner, 3)).toBeGreaterThan(
      20 * elementsNear(coarse.mesh, corner, 3),
    )
    const farRatio = elementsNear(refined.mesh, far, 4) / elementsNear(coarse.mesh, far, 4)
    expect(farRatio).toBeLessThan(1.5)
  })
})
