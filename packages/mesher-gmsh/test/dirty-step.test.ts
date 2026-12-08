import { rmSync } from "node:fs"
import { join } from "node:path"
import { tempDir } from "@loadpath/temp/testing"
import {
  type DeclaredUnit,
  type ImportReport,
  type Vec3,
  importReportLines,
} from "@loadpath/contracts"
import { ToolsLive } from "@loadpath/tools"
import { Effect } from "effect"
import { afterAll, describe, expect, it } from "vitest"
import { type FaceId, healGeometry, importGeometry, mesh } from "../src/index.ts"
import { MESH_JOB, importJob, runHelper } from "../src/helper.ts"
import { ImportResponse, MeshResponse } from "../src/schema.ts"

// Messy STEP files as small synthetic parts (fixtures/make_fixtures.py): a shell with no solid,
// faces that pass through each other, and a surface the 2D mesher fails on.

const fixture = (name: string) => join(import.meta.dirname, "fixtures", `${name}.step`)
const created: string[] = []
const workDir = () => {
  const dir = tempDir("loadpath-dirty-")
  created.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** The report as the import reply words it, for the part's bounding box. */
const reportLines = (index: {
  readonly bodies: readonly { readonly bbox: { readonly min: Vec3; readonly max: Vec3 } }[]
  readonly report: ImportReport
  readonly declaredUnit: DeclaredUnit
}): string[] => {
  const lo = [0, 1, 2].map((i) => Math.min(...index.bodies.map((b) => b.bbox.min[i] ?? 0)))
  const hi = [0, 1, 2].map((i) => Math.max(...index.bodies.map((b) => b.bbox.max[i] ?? 0)))
  return importReportLines(
    index.report,
    Math.hypot(...hi.map((h, i) => h - (lo[i] ?? 0))),
    index.declaredUnit,
  )
}

const DEADLINE = "120 seconds"
const load = (name: string) =>
  Effect.runPromise(
    importGeometry(fixture(name), workDir()).pipe(
      Effect.timeout(DEADLINE),
      Effect.provide(ToolsLive),
    ),
  )

/**
 * The mesh helper's raw response, with surfaces made to fail (`failSurfaces`) or to keep inverted
 * triangles (`invalidSurfaces`) while their curvature floor is below the given fraction.
 */
const meshFailing = (
  name: string,
  globalSize: number,
  failSurfaces: Record<FaceId, number>,
  invalidSurfaces: Record<FaceId, number> = {},
) =>
  Effect.runPromise(
    runHelper(
      MESH_JOB,
      {
        stepPath: fixture(name),
        workDir: workDir(),
        globalSize,
        refinements: [],
        failSurfaces,
        invalidSurfaces,
      },
      MeshResponse,
    ).pipe(Effect.timeout(DEADLINE), Effect.provide(ToolsLive)),
  )

describe("a STEP with surfaces but no solid", () => {
  it("is sewn into one watertight solid, and import says so with its volume", async () => {
    const { index } = await load("open-shell")
    // 40 x 30 x 20 block less a 10 mm hole: 24,000 − 25π · 20.
    const expected = 24_000 - 500 * Math.PI
    expect(index.bodies).toHaveLength(1)
    expect(index.bodies[0]?.volume).toBeCloseTo(expected, 0)
    expect(index.faces).toHaveLength(7)
    const [repair] = index.report.repairs
    expect(repair).toMatchObject({ kind: "closed-shell", faces: 7 })
    // The top face was lifted 0.2 um: sewing needed more than OpenCASCADE's 1e-7 mm.
    expect(repair?.kind === "closed-shell" && repair.tolerance).toBeGreaterThan(2e-4)
    expect(reportLines(index)).toEqual([
      "The part is a closed solid.",
      "The file had surfaces but no solid. Loadpath closed them into a solid; check the volume: 22.4 cm³.",
    ])
  })

  it("meshes as the solid it was sewn into, with the import's face ids", async () => {
    const { index } = await load("open-shell")
    const meshed = await Effect.runPromise(
      mesh({
        stepPath: fixture("open-shell"),
        workDir: workDir(),
        globalSize: 4,
        refinements: [],
        order: 2,
      }).pipe(Effect.timeout(DEADLINE), Effect.provide(ToolsLive)),
    )
    expect(meshed.quality.minSICN).toBeGreaterThan(0)
    expect(Object.keys(meshed.mesh.faceNodeSets).toSorted()).toEqual(
      index.faces.map((f) => f.id).toSorted(),
    )
  })
})

describe("the import report", () => {
  it("names the faces that pass through each other", async () => {
    const { index } = await load("crossing")
    const crossings = index.report.issues.filter((i) => i.kind === "self-intersection")
    expect(crossings).toHaveLength(1)
    // The bottom and the dipping top: the two faces normal to Z.
    const zFaces = index.faces
      .filter((f) => f.kind !== "plane" || Math.abs(f.normal[2]) > 0.5)
      .map((f) => f.id)
    expect(crossings[0]?.faces.toSorted()).toEqual(zFaces.toSorted())
    expect(index.report.counts).toEqual({ "self-intersection": 1 })
  })

  it("calls a solid with a pole closed", async () => {
    // A cone's tip is a zero-length edge on one face only. NIST CTC-01 has two, and every NIST
    // part was called not closed.
    const { index } = await load("cone-tip")
    expect(index.report.closed).toBe(true)
  })

  it("is empty for a clean solid", async () => {
    const { index } = await load("tiny-hole")
    expect(index.report).toMatchObject({ closed: true, repairs: [], issues: [], counts: {} })
    expect(reportLines(index)).toEqual(["The part is a closed solid."])
  })
})

describe("a bore whose surface Gmsh cannot name", () => {
  // NIST CTC-01 writes its bolt bores as one cylindrical face between two whole circles, with no
  // seam edge; Gmsh then calls the surface type "Unknown" and import called the face "other", so
  // the bores were never named holes (CTC-01, FTC-06, FTC-07 and FTC-10 had none).
  it("is recognised as the cylinder it is, so it can be a hole", async () => {
    const { index } = await load("seamless-bore")
    const bore = index.faces.find((f) => f.kind !== "plane")
    expect(bore).toMatchObject({
      kind: "cylinder",
      radius: expect.closeTo(5, 6),
      concave: true,
      axis: { origin: [20, 15, expect.any(Number)], direction: [0, 0, 1] },
    })
    expect(index.report.closed).toBe(true)
  })
})

describe("a curved face Gmsh cannot name", () => {
  it("is a cylinder only when it is no larger than the part", async () => {
    // A B-spline or lofted face is fitted with a cylinder; a nearly flat one fits a huge cylinder
    // (14 m on SimJEB bracket 379), which is not a hole or a boss.
    const arch = await load("gentle-arch")
    expect(arch.index.faces.filter((f) => f.kind === "cylinder")).toEqual([])
    const bored = await load("bspline-hole")
    const bores = bored.index.faces.filter((f) => f.kind === "cylinder")
    expect(bores.map((f) => f.kind === "cylinder" && f.concave)).toEqual([true])
  })
})

describe("a face OpenCASCADE cannot triangulate", () => {
  // The NASA CRM wing's pylon face: its stand-in triangles threw the volume check off by 10 %,
  // and every one of the wing's faces was then probed (464 of 557 s).
  it("is reported, and the part is still checked closed", async () => {
    const plain = await load("seamless-bore")
    const bore = plain.index.faces.find((f) => f.kind !== "plane")
    if (bore === undefined) throw new Error("no bore in seamless-bore.step")
    const response = await Effect.runPromise(
      runHelper(
        importJob(0),
        { stepPath: fixture("seamless-bore"), workDir: workDir(), untriangulated: [bore.id] },
        ImportResponse,
      ).pipe(Effect.timeout(DEADLINE), Effect.provide(ToolsLive)),
    )
    const { report } = response.index
    expect(report.closed).toBe(true)
    expect(report.issues).toEqual([{ kind: "untriangulated-face", face: bore.id }])
    expect(reportLines(response.index)[1]).toMatch(
      /^Import found 1 face that could not be drawn \(faces f\d+\)/,
    )
  })
})

describe("geometry healing", () => {
  it("removes a sliver face and its tiny edges, and says what changed", async () => {
    const before = await load("sliver-corner")
    expect(before.index.report.counts).toEqual({ "sliver-face": 1, "tiny-edge": 2 })

    const healedPath = join(workDir(), "sliver-corner.healed.step")
    const repair = await Effect.runPromise(
      healGeometry(fixture("sliver-corner"), healedPath, 0.01).pipe(
        Effect.timeout(DEADLINE),
        Effect.provide(ToolsLive),
      ),
    )
    expect(repair).toMatchObject({
      kind: "healed",
      tolerance: 0.01,
      before: { "sliver-face": 1, "tiny-edge": 2 },
      after: { "sliver-face": 0, "tiny-edge": 0 },
    })
    expect(Math.abs(repair.volumeAfter - repair.volumeBefore)).toBeLessThan(0.01)

    const after = await Effect.runPromise(
      importGeometry(healedPath, workDir()).pipe(
        Effect.timeout(DEADLINE),
        Effect.provide(ToolsLive),
      ),
    )
    expect(after.index.faces).toHaveLength(6)
    expect(after.index.report.counts).toEqual({})
  })
})

describe("a surface the 2D mesher fails on", () => {
  it("is re-meshed alone, and the reply says which face and what meshed it", async () => {
    const { index } = await load("mixed-fillets")
    const clean = await meshFailing("mixed-fillets", 3, {})
    expect(clean.surfaceFixes).toEqual([])

    // A 0.3 mm fillet, made to fail (as bracket 0's periodic f252 does) until curvature sizing on
    // it stops at 0.3 of the size: the second remedy, 0.5, meshes it.
    const fillet = index.faces.find((f) => f.kind === "cylinder" && Math.abs(f.radius - 0.3) < 1e-6)
    if (fillet === undefined) throw new Error("no 0.3 mm fillet in mixed-fillets.step")
    const rescued = await meshFailing("mixed-fillets", 3, { [fillet.id]: 0.3 })
    expect(rescued.surfaceFixes).toEqual([
      {
        face: fillet.id,
        error: expect.stringContaining("Impossible to mesh periodic surface"),
        algorithm: "Frontal-Delaunay",
        curvatureFloor: 0.5,
      },
    ])
    // Only that surface changed: the whole part did not fall back to a coarser curvature floor,
    // which would drop the elements on every other fillet.
    expect(rescued.quality.elements / clean.quality.elements).toBeGreaterThan(0.9)
  })
})

describe("a surface the 2D mesher leaves with inverted triangles", () => {
  it("is re-meshed alone, before the inverted triangles can stop the 3D mesh", async () => {
    // SimJEB bracket 124's refined re-mesh left 2 inverted triangles on f191, next to a sliver
    // face; Gmsh only warned, and its 3D mesher then stopped on "a segment and a facet intersect".
    const { index } = await load("mixed-fillets")
    const fillet = index.faces.find((f) => f.kind === "cylinder" && Math.abs(f.radius - 0.3) < 1e-6)
    if (fillet === undefined) throw new Error("no 0.3 mm fillet in mixed-fillets.step")
    const rescued = await meshFailing("mixed-fillets", 3, {}, { [fillet.id]: 0.3 })
    expect(rescued.surfaceFixes).toEqual([
      {
        face: fillet.id,
        error: expect.stringContaining(`elements remain invalid in surface ${fillet.id.slice(1)}`),
        algorithm: "Frontal-Delaunay",
        curvatureFloor: 0.5,
      },
    ])
  })
})

describe("a part whose surface mesh crosses itself", () => {
  it("fails with Gmsh's reason and the import report's advice, not 'no tetrahedra'", async () => {
    const error = await Effect.runPromise(
      runHelper(
        MESH_JOB,
        { stepPath: fixture("crossing"), workDir: workDir(), globalSize: 3, refinements: [] },
        MeshResponse,
      ).pipe(Effect.flip, Effect.timeout(DEADLINE), Effect.provide(ToolsLive)),
    )
    expect(error.code).toBe("MeshingFailed")
    expect(error.message).toContain("A segment and a facet intersect")
    expect(error.message).not.toContain("no tetrahedra")
    expect(error.fix).toContain("pass through each other")
  })
})

const meshFails = (name: string, failSurfaces: Record<FaceId, number> = {}) =>
  Effect.runPromise(
    runHelper(
      MESH_JOB,
      {
        stepPath: fixture(name),
        workDir: workDir(),
        globalSize: 3,
        refinements: [],
        failSurfaces,
      },
      MeshResponse,
    ).pipe(Effect.flip, Effect.timeout(DEADLINE), Effect.provide(ToolsLive)),
  )

describe("a meshing failure", () => {
  it("names the surface no remedy could mesh", async () => {
    const { index } = await load("mixed-fillets")
    const fillet = index.faces.find((f) => f.kind === "cylinder" && Math.abs(f.radius - 0.3) < 1e-6)
    if (fillet === undefined) throw new Error("no 0.3 mm fillet in mixed-fillets.step")
    // Failing below a floor of 2 fails every remedy (the last is a floor of 1).
    const error = await meshFails("mixed-fillets", { [fillet.id]: 2 })
    expect(error.code).toBe("MeshingFailed")
    expect(error.faces).toEqual([fillet.id])
  })

  it("names no face when Gmsh does not say where (its 3D check gives only a point)", async () => {
    // The import report names the crossing faces; the server falls back to it.
    const error = await meshFails("crossing")
    expect(error.code).toBe("MeshingFailed")
    expect(error.faces).toBeUndefined()
  })
})
