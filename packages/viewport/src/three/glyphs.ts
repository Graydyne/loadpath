import { BufferGeometry, ConeGeometry, CylinderGeometry, Matrix4, Quaternion, Vector3 } from "three"
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js"

export type Vec3 = readonly [number, number, number]

/**
 * Arrow along +Y with its tip at the origin and its tail at y = length,
 * so an instance placed at a surface point and aimed along −normal touches the surface.
 */
export function createArrowGeometry(
  length = 1,
  headFraction = 0.32,
  radius = 0.06,
): BufferGeometry {
  const headLen = length * headFraction
  const head = new ConeGeometry(radius * 2.4, headLen, 18, 1)
  head.rotateX(Math.PI) // tip toward −Y
  head.translate(0, headLen / 2, 0)
  const shaft = new CylinderGeometry(radius, radius, length - headLen, 10, 1)
  shaft.translate(0, headLen + (length - headLen) / 2, 0)
  const merged = mergeGeometries([head.toNonIndexed(), shaft.toNonIndexed()])
  head.dispose()
  shaft.dispose()
  return merged ?? new BufferGeometry()
}

/** A short cone + disc "fixed" marker in the SolidWorks style: tip on the face. */
export function createFixtureGeometry(size = 1): BufferGeometry {
  const cone = new ConeGeometry(size * 0.28, size * 0.55, 16, 1)
  cone.rotateX(Math.PI)
  cone.translate(0, size * 0.275, 0)
  const disc = new CylinderGeometry(size * 0.34, size * 0.34, size * 0.08, 20, 1)
  disc.translate(0, size * 0.62, 0)
  const merged = mergeGeometries([cone.toNonIndexed(), disc.toNonIndexed()])
  cone.dispose()
  disc.dispose()
  return merged ?? new BufferGeometry()
}

const UP = new Vector3(0, 1, 0)

/** Matrix placing a +Y glyph so its tip sits at `at` and it points along `dir`. */
export function glyphMatrix(at: Vec3, dir: Vec3, scale: number, out = new Matrix4()): Matrix4 {
  const d = new Vector3(dir[0], dir[1], dir[2]).normalize().negate() // glyph body extends opposite to dir
  const q = new Quaternion().setFromUnitVectors(UP, d)
  return out.compose(new Vector3(at[0], at[1], at[2]), q, new Vector3(scale, scale, scale))
}

/**
 * Pick up to `count` well-spread points on a set of triangles (farthest-point sampling
 * over triangle centroids). Returns centroid and normal for each point.
 */
export function spreadPoints(
  positions: Float32Array,
  normals: Float32Array | undefined,
  indices: Uint32Array,
  triangles: readonly number[],
  count: number,
): { at: Vec3; normal: Vec3 }[] {
  const cents: { p: Vec3; n: Vec3 }[] = []
  for (const t of triangles) {
    const a = indices[t * 3] ?? 0
    const b = indices[t * 3 + 1] ?? 0
    const c = indices[t * 3 + 2] ?? 0
    const p: Vec3 = [
      ((positions[a * 3] ?? 0) + (positions[b * 3] ?? 0) + (positions[c * 3] ?? 0)) / 3,
      ((positions[a * 3 + 1] ?? 0) + (positions[b * 3 + 1] ?? 0) + (positions[c * 3 + 1] ?? 0)) / 3,
      ((positions[a * 3 + 2] ?? 0) + (positions[b * 3 + 2] ?? 0) + (positions[c * 3 + 2] ?? 0)) / 3,
    ]
    let n: Vec3
    if (normals) {
      n = [
        ((normals[a * 3] ?? 0) + (normals[b * 3] ?? 0) + (normals[c * 3] ?? 0)) / 3,
        ((normals[a * 3 + 1] ?? 0) + (normals[b * 3 + 1] ?? 0) + (normals[c * 3 + 1] ?? 0)) / 3,
        ((normals[a * 3 + 2] ?? 0) + (normals[b * 3 + 2] ?? 0) + (normals[c * 3 + 2] ?? 0)) / 3,
      ]
    } else {
      const u = new Vector3(
        (positions[b * 3] ?? 0) - (positions[a * 3] ?? 0),
        (positions[b * 3 + 1] ?? 0) - (positions[a * 3 + 1] ?? 0),
        (positions[b * 3 + 2] ?? 0) - (positions[a * 3 + 2] ?? 0),
      )
      const w = new Vector3(
        (positions[c * 3] ?? 0) - (positions[a * 3] ?? 0),
        (positions[c * 3 + 1] ?? 0) - (positions[a * 3 + 1] ?? 0),
        (positions[c * 3 + 2] ?? 0) - (positions[a * 3 + 2] ?? 0),
      )
      const x = u.cross(w).normalize()
      n = [x.x, x.y, x.z]
    }
    cents.push({ p, n })
  }
  if (cents.length === 0) return []
  const mean: Vec3 = cents.reduce<Vec3>(
    (m, c) => [m[0] + c.p[0], m[1] + c.p[1], m[2] + c.p[2]],
    [0, 0, 0],
  )
  const mc: Vec3 = [mean[0] / cents.length, mean[1] / cents.length, mean[2] / cents.length]
  const d2 = (a: Vec3, b: Vec3) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2
  let first = 0
  let best = Infinity
  cents.forEach((c, i) => {
    const d = d2(c.p, mc)
    if (d < best) {
      best = d
      first = i
    }
  })
  const chosen = [first]
  const minD = cents.map((c) => d2(c.p, cents[first]?.p ?? mc))
  while (chosen.length < Math.min(count, cents.length)) {
    let far = -1
    let farD = -1
    minD.forEach((d, i) => {
      if (d > farD) {
        farD = d
        far = i
      }
    })
    if (far < 0 || farD <= 0) break
    chosen.push(far)
    const fp = cents[far]?.p ?? mc
    cents.forEach((c, i) => {
      minD[i] = Math.min(minD[i] ?? Infinity, d2(c.p, fp))
    })
  }
  return chosen.map((i) => {
    const c = cents[i] ?? { p: mc, n: [0, 0, 1] as Vec3 }
    const l = Math.hypot(c.n[0], c.n[1], c.n[2]) || 1
    return { at: c.p, normal: [c.n[0] / l, c.n[1] / l, c.n[2] / l] as Vec3 }
  })
}
