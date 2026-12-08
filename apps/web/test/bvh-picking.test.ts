import { describe, expect, it } from "vitest"
import { type Intersection, Mesh, Ray, Raycaster, Vector3 } from "three"
import type { Author } from "@loadpath/contracts"
import { buildSurfaceGeometry } from "@loadpath/viewport/three"
import { bvhRaycast } from "../src/components/viewport/bvh-raycast"
import { MockSessionClient } from "../src/client/mock/mock-session"
import { loadGeometryScene } from "../src/state/scene-loader"

// The part is picked through a bounds tree (bvhRaycast, used by PartMesh). Picking maps each
// hit's triangle to a face (triangleFace), so the tree must find the same triangles, at the same
// distances, as three.js's own raycast, and must leave the index buffer as it was.

/** The sample bracket's surface, built as PartMesh builds it. */
async function bracketSurface() {
  const c = new MockSessionClient({ agentLatencyMs: 0, runDurationMs: 0 })
  const you: Author = { kind: "human", name: "You" }
  await c.execute({ cmd: "geometry.import", path: "l-bracket.step" }, you)
  const r = await c.snapshot()
  if (!r.ok) throw new Error(r.error.message)
  const g = r.snapshot.geometry
  if (g.status !== "loaded" || g.tessellation === null) throw new Error("a part")
  const scene = await loadGeometryScene(c, g.tessellation, new AbortController().signal)
  c.close()
  return buildSurfaceGeometry(scene.surface).geometry
}

/** A fixed-seed generator, so a failing ray can be replayed. */
function seeded(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

const hitsOf = (mesh: Mesh, ray: Ray) => {
  const raycaster = new Raycaster(ray.origin, ray.direction)
  const hits: Intersection[] = []
  mesh.raycast(raycaster, hits)
  return hits
    .toSorted((a, b) => a.distance - b.distance)
    .map((h) => ({ faceIndex: h.faceIndex, distance: Math.round(h.distance * 1e6) / 1e6 }))
}

describe("bounds tree picking", () => {
  it("finds every triangle three.js finds, at the same distance, and keeps the index", async () => {
    const geometry = await bracketSurface()
    const index = geometry.index === null ? null : Array.from(geometry.index.array)
    const plain = new Mesh(geometry)
    plain.raycast = Mesh.prototype.raycast
    const fast = new Mesh(geometry.clone())
    fast.raycast = bvhRaycast

    geometry.computeBoundingBox()
    const box = geometry.boundingBox
    if (box === null) throw new Error("a bounding box")
    const size = box.getSize(new Vector3())
    const random = seeded(7)
    let hit = 0
    for (let i = 0; i < 200; i++) {
      const through = new Vector3(random(), random(), random()).multiply(size).add(box.min)
      const direction = new Vector3(random() - 0.5, random() - 0.5, random() - 0.5).normalize()
      const origin = through.clone().addScaledVector(direction, -2 * size.length())
      const ray = new Ray(origin, direction)
      const expected = hitsOf(plain, ray)
      if (expected.length > 0) hit++
      expect(hitsOf(fast, ray), `ray ${i}`).toEqual(expected)
    }
    // Most rays pass through the part, so the comparison is not vacuous.
    expect(hit).toBeGreaterThan(100)
    // The first ray built the tree, and building it left the index as it was.
    expect(fast.geometry.boundsTree).toBeDefined()
    expect(fast.geometry.index === null ? null : Array.from(fast.geometry.index.array)).toEqual(
      index,
    )
  })
})
