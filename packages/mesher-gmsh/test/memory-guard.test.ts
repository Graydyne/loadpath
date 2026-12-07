import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { ToolMemory, type ToolServices, ToolsLive, resolveTools, toolsLayer } from "@loadpath/tools"
import { Effect, Schema } from "effect"
import { afterAll, describe, expect, it } from "vitest"
import { type MeasuredPart, type MeshRequest, type MesherError, mesh } from "../src/index.ts"
import { MESH_JOB, runHelper } from "../src/helper.ts"
import type { FaceId } from "../src/types.ts"

/*
 * A mesh that cannot fit in memory never reaches the machine's limit: it is refused before Gmsh
 * starts when the part is known, refused by the helper before it meshes, stopped by the helper's
 * element cap while Gmsh meshes, and killed by the process memory cap as the last guard.
 * (A 0.05 mm mesh of a 78 mm bracket is some 700 million elements, about a terabyte.)
 */

const created: string[] = []
const workDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "loadpath-memory-guard-"))
  created.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const BRACKET = join(import.meta.dirname, "..", "..", "..", "examples", "l-bracket.step")
const bracket: MeasuredPart = {
  bodies: [{ volume: 18_917, bbox: { min: [0, 0, 0], max: [60, 40, 30] } }],
  faces: [{ id: "f1" as FaceId, area: 9147 }],
}

const request = (globalSize: number, extra: Partial<MeshRequest> = {}): MeshRequest => ({
  stepPath: BRACKET,
  workDir: workDir(),
  globalSize,
  refinements: [],
  order: 2,
  ...extra,
})

const failure = <A>(effect: Effect.Effect<A, MesherError, ToolServices>): Promise<MesherError> =>
  Effect.runPromise(Effect.flip(effect).pipe(Effect.provide(ToolsLive)))

/** The cap the helper's element limit derives from, with memory sampling out of the way. */
const memory = (bytes: number) => ({ limitBytes: () => bytes, sampleEvery: "1 hour" }) as const

describe("mesh of a size far too small for the part", () => {
  it("is refused before Gmsh starts when the part is known", async () => {
    // A Python that does not exist: starting the helper would fail with ToolMissing.
    const noPython = toolsLayer({ ...resolveTools(), python: "/no/such/python" })
    const error = await Effect.runPromise(
      Effect.flip(mesh(request(0.05, { part: bracket }))).pipe(
        Effect.provideService(ToolMemory, memory(16e9)),
        Effect.provide(noPython),
      ),
    )
    expect(error.code).toBe("MeshTooLarge")
    expect(error.message).toMatch(
      /about [\d.]+ (million|billion) elements and need about [\d.]+ GB of memory/,
    )
    expect(error.fix).toMatch(/coarser global size/)
  })

  it("is refused by the helper before it meshes when the part is not given", async () => {
    const started = Date.now()
    const error = await failure(
      mesh(request(0.05)).pipe(Effect.provideService(ToolMemory, memory(2e9))),
    )
    expect(error.code).toBe("MeshTooLarge")
    expect(error.message).toMatch(/meshing was not started/)
    expect(Date.now() - started).toBeLessThan(20_000)
  })
})

describe("the helper's element cap", () => {
  it("stops Gmsh while it meshes a refinement far finer than the cap allows", async () => {
    // Global 5 mm passes the bulk check; a 0.3 mm ball over most of the part does not fit 20k
    // elements (88 MB at the estimate's 1.4 kB per element above 60 MB).
    const ball = {
      by: "around" as const,
      around: { center: [30, 20, 15] as const, radius: 40 },
      size: 0.3,
    }
    const error = await failure(
      mesh(request(5, { refinements: [ball] })).pipe(
        Effect.provideService(ToolMemory, memory(88e6)),
      ),
    )
    expect(error.code).toBe("MeshTooLarge")
    expect(error.message).toMatch(/meshing was stopped/)
  })
})

describe("the process memory cap on the mesh helper", () => {
  it("stops a mesh that outgrows it with OutOfMemory", async () => {
    // 0.7 mm: about 220k elements, which peak near 190 MB; capped at 120 MB, with no element cap.
    const error = await failure(
      runHelper(
        MESH_JOB,
        { stepPath: BRACKET, workDir: workDir(), globalSize: 0.7, refinements: [] },
        Schema.Unknown,
        120e6,
      ).pipe(
        Effect.provideService(ToolMemory, { limitBytes: () => 16e9, sampleEvery: "200 millis" }),
      ),
    )
    expect(error.code).toBe("OutOfMemory")
    expect(error.message).toMatch(/Meshing the part was stopped: it held [\d.]+ GB of memory/)
  })
})
