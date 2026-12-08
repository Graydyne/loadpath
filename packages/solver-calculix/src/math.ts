import type { Vec3 } from "./types.ts"

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
export const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s]
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export const norm = (a: Vec3): number => Math.hypot(a[0], a[1], a[2])
export const unit = (a: Vec3): Vec3 => scale(a, 1 / norm(a))

/** Solve a 3×3 system (row-major `m`) by Cramer's rule; undefined when singular. */
export const solve3 = (m: readonly number[], b: Vec3): Vec3 | undefined => {
  // A matrix with fewer than 9 entries has a NaN determinant: no solution.
  const [a = NaN, bb = NaN, c = NaN, d = NaN, e = NaN, f = NaN, g = NaN, h = NaN, i = NaN] = m
  const det = a * (e * i - f * h) - bb * (d * i - f * g) + c * (d * h - e * g)
  if (!Number.isFinite(det) || Math.abs(det) < 1e-300) return undefined
  const x = (b[0] * (e * i - f * h) - bb * (b[1] * i - f * b[2]) + c * (b[1] * h - e * b[2])) / det
  const y = (a * (b[1] * i - f * b[2]) - b[0] * (d * i - f * g) + c * (d * b[2] - b[1] * g)) / det
  const z = (a * (e * b[2] - b[1] * h) - bb * (d * b[2] - b[1] * g) + b[0] * (d * h - e * g)) / det
  return [x, y, z]
}

/** Von Mises stress from components xx yy zz xy yz zx. */
export const vonMises = (
  xx: number,
  yy: number,
  zz: number,
  xy: number,
  yz: number,
  zx: number,
): number =>
  Math.sqrt(
    0.5 * ((xx - yy) ** 2 + (yy - zz) ** 2 + (zz - xx) ** 2) + 3 * (xy * xy + yz * yz + zx * zx),
  )

/**
 * Eigenvalues of the symmetric stress tensor, descending (σ1 ≥ σ2 ≥ σ3).
 * Closed form (trigonometric solution of the characteristic cubic).
 */
export const principal = (
  xx: number,
  yy: number,
  zz: number,
  xy: number,
  yz: number,
  zx: number,
): Vec3 => {
  const p1 = xy * xy + yz * yz + zx * zx
  const mean = (xx + yy + zz) / 3
  if (p1 === 0) {
    const sorted = [xx, yy, zz].toSorted((a, b) => b - a)
    return [sorted[0] ?? 0, sorted[1] ?? 0, sorted[2] ?? 0]
  }
  const p2 = (xx - mean) ** 2 + (yy - mean) ** 2 + (zz - mean) ** 2 + 2 * p1
  const p = Math.sqrt(p2 / 6)
  if (p === 0) return [mean, mean, mean]
  const b11 = (xx - mean) / p
  const b22 = (yy - mean) / p
  const b33 = (zz - mean) / p
  const b12 = xy / p
  const b23 = yz / p
  const b13 = zx / p
  const detB =
    b11 * (b22 * b33 - b23 * b23) - b12 * (b12 * b33 - b23 * b13) + b13 * (b12 * b23 - b22 * b13)
  const r = Math.min(1, Math.max(-1, detB / 2))
  const phi = Math.acos(r) / 3
  const s1 = mean + 2 * p * Math.cos(phi)
  const s3 = mean + 2 * p * Math.cos(phi + (2 * Math.PI) / 3)
  return [s1, 3 * mean - s1 - s3, s3]
}

/**
 * Eigen-decomposition of a small symmetric matrix (row-major, n×n) by cyclic Jacobi rotations.
 * Returns eigenvalues and the matching eigenvectors (as rows).
 */
export const symmetricEigen = (
  matrix: readonly number[],
  n: number,
): { values: number[]; vectors: number[][] } => {
  const a = [...matrix]
  const v: number[][] = Array.from({ length: n }, (_row, i) =>
    Array.from({ length: n }, (_col, j) => (i === j ? 1 : 0)),
  )
  const at = (i: number, j: number) => a[i * n + j] ?? 0
  const set = (i: number, j: number, x: number) => {
    a[i * n + j] = x
  }
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += at(i, j) ** 2
    if (
      off <
      1e-30 *
        Math.max(
          1e-300,
          a.reduce((s, x) => s + x * x, 0),
        )
    )
      break
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = at(p, q)
        if (apq === 0) continue
        const theta = (at(q, q) - at(p, p)) / (2 * apq)
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1))
        const c = 1 / Math.sqrt(t * t + 1)
        const s = t * c
        for (let k = 0; k < n; k++) {
          const akp = at(k, p)
          const akq = at(k, q)
          set(k, p, c * akp - s * akq)
          set(k, q, s * akp + c * akq)
        }
        for (let k = 0; k < n; k++) {
          const apk = at(p, k)
          const aqk = at(q, k)
          set(p, k, c * apk - s * aqk)
          set(q, k, s * apk + c * aqk)
        }
        const rp = v[p]
        const rq = v[q]
        if (rp === undefined || rq === undefined) continue
        for (let k = 0; k < n; k++) {
          const vp = rp[k] ?? 0
          const vq = rq[k] ?? 0
          rp[k] = c * vp - s * vq
          rq[k] = s * vp + c * vq
        }
      }
    }
  }
  return { values: Array.from({ length: n }, (_, i) => at(i, i)), vectors: v }
}
