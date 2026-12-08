import type { BufferGeometry, Intersection, Mesh, Raycaster } from "three"
import { acceleratedRaycast, MeshBVH, type MeshBVHOptions } from "three-mesh-bvh"

// 0.8.3 reads `indirect` (README, constructor options) but its types leave it out.
// test/bvh-picking.test.ts holds the behaviour: same hits as three.js, index untouched.
const OPTIONS: MeshBVHOptions & { readonly indirect: true } = { indirect: true }

/** The geometry's bounds tree, built once. `indirect` leaves the index (triangle → face) as is. */
const treeOf = (g: BufferGeometry) => (g.boundsTree ??= new MeshBVH(g, OPTIONS))

/**
 * The part's raycast through a bounds tree, so a pointer move tests a few triangles instead of
 * every one. Every hit is kept (Select Other and the right-click menu read them all).
 */
export function bvhRaycast(this: Mesh, raycaster: Raycaster, hits: Intersection[]) {
  treeOf(this.geometry)
  acceleratedRaycast.call(this, raycaster, hits)
}

/**
 * Build the tree when the browser is idle (tens of ms on a fine result), so neither the first
 * hover nor each keystroke in the deformation scale waits for it. Returns the cancel.
 */
export function buildTreeWhenIdle(g: BufferGeometry): () => void {
  const build = () => void treeOf(g)
  if (typeof requestIdleCallback !== "function") {
    const t = setTimeout(build, 0)
    return () => clearTimeout(t)
  }
  const id = requestIdleCallback(build, { timeout: 1000 })
  return () => cancelIdleCallback(id)
}
