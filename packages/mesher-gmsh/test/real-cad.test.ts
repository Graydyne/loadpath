import { createHash } from "node:crypto"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { ToolsLive } from "@loadpath/tools"
import { Effect } from "effect"
import { afterAll, describe, expect, it } from "vitest"
import { type FaceId, type MeshQuality, importGeometry, mesh } from "../src/index.ts"
import { medianEdgeOn } from "./measure.ts"

// Shapes from real CAD (the SimJEB brackets) that made the mesher hang, as small synthetic parts:
// see fixtures/make_fixtures.py. Each must mesh at an ordinary size in bounded time.

const fixture = (name: string) => join(import.meta.dirname, "fixtures", `${name}.step`)
const created: string[] = []
const workDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "loadpath-real-cad-"))
  created.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** Interrupting the mesh kills the helper, so a hang fails here instead of leaving Gmsh running. */
const DEADLINE = "60 seconds"
/** The server's mesh check: no inverted element, at most 1% below quality 0.2. */
const POOR_ELEMENT_LIMIT = 0.01

const meshPart = (
  stepPath: string,
  globalSize: number,
  refinements: { faces: FaceId[]; size: number }[] = [],
  dir: string = workDir(),
) =>
  Effect.runPromise(
    mesh({
      stepPath,
      workDir: dir,
      globalSize,
      refinements: refinements.map((r) => ({ by: "faces" as const, ...r })),
      order: 2,
    }).pipe(Effect.timeout(DEADLINE), Effect.provide(ToolsLive)),
  )

const expectUsable = (quality: MeshQuality) => {
  expect(quality.minSICN).toBeGreaterThan(0)
  expect(quality.fractionBelow02).toBeLessThanOrEqual(POOR_ELEMENT_LIMIT)
}

describe("meshing real-CAD shapes", () => {
  it("meshes a cone that closes to a sharp tip", async () => {
    const { quality } = await meshPart(fixture("cone-tip"), 3)
    expectUsable(quality)
  })

  it("meshes corner blends whose curvature is singular (fillets of 0.3 and 3 mm meeting)", async () => {
    for (const size of [3, 5]) {
      const { quality } = await meshPart(fixture("mixed-fillets"), size)
      expectUsable(quality)
    }
  })

  it("meshes a refined small fillet at the size the refinement asks for", async () => {
    const { index } = await Effect.runPromise(
      importGeometry(fixture("mixed-fillets"), workDir()).pipe(Effect.provide(ToolsLive)),
    )
    const fillet = index.faces.find((f) => f.kind === "cylinder" && Math.abs(f.radius - 0.3) < 1e-6)
    if (fillet === undefined) throw new Error("no 0.3 mm fillet in mixed-fillets.step")

    // The curvature floor is a fraction of the size asked for at each point, so inside a refinement
    // it falls with the refinement: a floor taken from the 5 mm global size would hold these
    // elements at 0.5 mm or more.
    const refined = await meshPart(fixture("mixed-fillets"), 5, [{ faces: [fillet.id], size: 0.1 }])
    expectUsable(refined.quality)
    expect(medianEdgeOn(refined.mesh, [fillet.id])).toBeLessThan(0.15)
  })

  it("gives the same mesh, byte for byte, every time", async () => {
    // Gmsh's high-order optimizer ordered its work by heap address, so this part meshed to
    // different bytes on each run; the singularity check and caching need one answer.
    const hashes: string[] = []
    for (let run = 0; run < 3; run++) {
      const dir = workDir()
      await meshPart(fixture("mixed-fillets"), 3, [], dir)
      hashes.push(
        createHash("sha256")
          .update(readFileSync(join(dir, "mesh.bin")))
          .digest("hex"),
      )
    }
    expect(new Set(hashes).size).toBe(1)
  })
})
