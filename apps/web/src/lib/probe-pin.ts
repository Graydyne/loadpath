import type { Vec3 } from "@loadpath/contracts"

/*
 * Where an agent's pinned probe sits on the drawn result: the skin triangle nearest the probed
 * point and the point's barycentric weights on it, the same anchor a click on the part makes.
 */

type Three<T> = readonly [T, T, T]

const sub = (u: Vec3, v: Vec3): Vec3 => [u[0] - v[0], u[1] - v[1], u[2] - v[2]]
const dot = (u: Vec3, v: Vec3) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2]

/** Closest point on triangle abc to p, as barycentric weights (Ericson, Real-Time Collision Detection 5.1.5). */
function closestWeights(p: Vec3, a: Vec3, b: Vec3, c: Vec3): Three<number> {
  const ab = sub(b, a)
  const ac = sub(c, a)
  const ap = sub(p, a)
  const d1 = dot(ab, ap)
  const d2 = dot(ac, ap)
  if (d1 <= 0 && d2 <= 0) return [1, 0, 0]
  const bp = sub(p, b)
  const d3 = dot(ab, bp)
  const d4 = dot(ac, bp)
  if (d3 >= 0 && d4 <= d3) return [0, 1, 0]
  const vc = d1 * d4 - d3 * d2
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3)
    return [1 - v, v, 0]
  }
  const cp = sub(p, c)
  const d5 = dot(ab, cp)
  const d6 = dot(ac, cp)
  if (d6 >= 0 && d5 <= d6) return [0, 0, 1]
  const vb = d5 * d2 - d1 * d6
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6)
    return [1 - w, 0, w]
  }
  const va = d3 * d6 - d5 * d4
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6))
    return [0, 1 - w, w]
  }
  const denom = 1 / (va + vb + vc)
  const v = vb * denom
  const w = vc * denom
  return [1 - v - w, v, w]
}

/** The skin vertices and weights of the surface point nearest `at`. */
export function anchorAt(
  surface: { readonly positions: Float32Array; readonly indices: Uint32Array },
  at: Vec3,
): { readonly nodes: Three<number>; readonly weights: Three<number> } {
  const { positions: p, indices: ix } = surface
  const vertex = (i: number): Vec3 => [p[i * 3] ?? 0, p[i * 3 + 1] ?? 0, p[i * 3 + 2] ?? 0]
  let best = { nodes: [0, 0, 0] as Three<number>, weights: [1, 0, 0] as Three<number> }
  let bestD = Infinity
  for (let t = 0; t + 2 < ix.length; t += 3) {
    const nodes: Three<number> = [ix[t] ?? 0, ix[t + 1] ?? 0, ix[t + 2] ?? 0]
    const [a, b, c] = [vertex(nodes[0]), vertex(nodes[1]), vertex(nodes[2])]
    const w = closestWeights(at, a, b, c)
    const q = (k: 0 | 1 | 2) => a[k] * w[0] + b[k] * w[1] + c[k] * w[2]
    const d = Math.hypot(q(0) - at[0], q(1) - at[1], q(2) - at[2])
    if (d < bestD) [best, bestD] = [{ nodes, weights: w }, d]
  }
  return best
}
