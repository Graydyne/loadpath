import { rmSync } from "node:fs"
import { tempDir } from "@loadpath/temp/testing"
import { solveLinearStatic } from "@loadpath/solver-calculix"
import { ToolsLive } from "@loadpath/tools"
import { Effect } from "effect"
import { describe, expect, it } from "vitest"
import {
  averagedStress,
  elementVonMises,
  errorEstimate,
  type RecoveryMesh,
} from "../src/pipeline/stress-recovery.ts"

/*
 * Stress recovery at its boundary: integration-point stresses in, element stress and the
 * Zienkiewicz–Zhu error estimate out. Synthetic fields check the estimate against the true error,
 * computed here independently by subdividing every element; one real CalculiX solve checks that
 * the element stresses average to the nodal stress CalculiX writes.
 */

type V3 = readonly [number, number, number]

/** C3D10 edges as corner pairs, in ccx node order 5..10. */
const EDGES = [
  [0, 1],
  [1, 2],
  [2, 0],
  [0, 3],
  [1, 3],
  [2, 3],
] as const

const det = (a: V3, b: V3, c: V3, d: V3) => {
  const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
  const w = [d[0] - a[0], d[1] - a[1], d[2] - a[2]]
  const [u0 = 0, u1 = 0, u2 = 0] = u
  const [v0 = 0, v1 = 0, v2 = 0] = v
  const [w0 = 0, w1 = 0, w2 = 0] = w
  return u0 * (v1 * w2 - v2 * w1) - u1 * (v0 * w2 - v2 * w0) + u2 * (v0 * w1 - v1 * w0)
}

/** A box `size` mm on a side, `n` cubes along each edge, each cut into 6 positive C3D10s. */
const boxMesh = (n: number, size: V3 = [1, 1, 1]): RecoveryMesh => {
  const coords: number[] = []
  const id = new Map<string, number>()
  const node = (p: V3): number => {
    const key = p.map((x) => x.toFixed(9)).join(",")
    const found = id.get(key)
    if (found !== undefined) return found
    id.set(key, coords.length / 3)
    for (const x of p) coords.push(x)
    return coords.length / 3 - 1
  }
  const at = (i: number): V3 => [coords[3 * i] ?? 0, coords[3 * i + 1] ?? 0, coords[3 * i + 2] ?? 0]
  const elements: number[] = []
  const paths = [
    [0, 1, 2],
    [0, 2, 1],
    [1, 0, 2],
    [1, 2, 0],
    [2, 0, 1],
    [2, 1, 0],
  ]
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++)
      for (let k = 0; k < n; k++)
        for (const path of paths) {
          const step = [i, j, k]
          const corners = [[...step]]
          for (const axis of path) {
            const next = [...(corners.at(-1) ?? step)]
            next[axis] = (next[axis] ?? 0) + 1
            corners.push(next)
          }
          const corner = (g: readonly number[] | undefined) =>
            node([
              ((g?.[0] ?? 0) * size[0]) / n,
              ((g?.[1] ?? 0) * size[1]) / n,
              ((g?.[2] ?? 0) * size[2]) / n,
            ])
          let c = [
            corner(corners[0]),
            corner(corners[1]),
            corner(corners[2]),
            corner(corners[3]),
          ] as const
          if (det(at(c[0]), at(c[1]), at(c[2]), at(c[3])) < 0) c = [c[1], c[0], c[2], c[3]]
          const mids = EDGES.map(([a, b]) => {
            const p = at(c[a])
            const q = at(c[b])
            return node([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2])
          })
          for (const vertex of [c, mids].flat()) elements.push(vertex)
        }
  return { nodes: Float64Array.from(coords), elements: Uint32Array.from(elements) }
}

const A = 0.138196601125011
const B = 0.585410196624968

/** Where each integration point of each element is (straight sides). */
const pointsOf = (mesh: RecoveryMesh): V3[] => {
  const out: V3[] = []
  for (let e = 0; e < mesh.elements.length / 10; e++) {
    const corner = (j: number): V3 => {
      const n = mesh.elements[10 * e + j] ?? 0
      return [mesh.nodes[3 * n] ?? 0, mesh.nodes[3 * n + 1] ?? 0, mesh.nodes[3 * n + 2] ?? 0]
    }
    for (let g = 0; g < 4; g++) {
      const w = [0, 1, 2, 3].map((j) => (j === g ? B : A))
      const p = [0, 1, 2].map((c) =>
        [0, 1, 2, 3].reduce((s, j) => s + (w[j] ?? 0) * (corner(j)[c] ?? 0), 0),
      )
      out.push([p[0] ?? 0, p[1] ?? 0, p[2] ?? 0])
    }
  }
  return out
}

/** Integration-point stresses sampled from a field of position (xx only). */
const sampled = (mesh: RecoveryMesh, field: (p: V3) => number): Float64Array => {
  const points = pointsOf(mesh)
  const out = new Float64Array(6 * points.length)
  points.forEach((p, i) => {
    out[6 * i] = field(p)
  })
  return out
}

const elastic = () => ({ E: 1000, nu: 0.3 })

/** Barycentric point → position in a straight-sided element with corners `c`. */
const toX = (c: readonly V3[], l: readonly number[]): V3 => {
  const p = [0, 1, 2].map((k) => l.reduce((s, x, j) => s + x * (c[j]?.[k] ?? 0), 0))
  return [p[0] ?? 0, p[1] ?? 0, p[2] ?? 0]
}

const m = (x: readonly number[], y: readonly number[]) => x.map((v, i) => (v + (y[i] ?? 0)) / 2)

/** A stress field the elements cannot represent exactly, so there is an error to estimate. */
const quadratic = ([x, y]: V3) => 10 * x * x + 4 * x * y

/** Edge-midpoint split of a tetrahedron (barycentric corners) into 8 of equal volume. */
const eighths = (t: readonly (readonly number[])[]): (readonly number[])[][] => {
  const [p0 = [], p1 = [], p2 = [], p3 = []] = t
  const [m01, m02, m03, m12, m13, m23] = [
    m(p0, p1),
    m(p0, p2),
    m(p0, p3),
    m(p1, p2),
    m(p1, p3),
    m(p2, p3),
  ]
  return [
    [p0, m01, m02, m03],
    [m01, p1, m12, m13],
    [m02, m12, p2, m23],
    [m03, m13, m23, p3],
    [m01, m02, m03, m13],
    [m01, m02, m12, m13],
    [m02, m03, m13, m23],
    [m02, m12, m13, m23],
  ]
}

/**
 * The true ∫ (σ − σh)ᵀ C⁻¹ (σ − σh) dV for a uniaxial exact field σ and the linear field σh through
 * the integration-point samples, by splitting each element into 8⁴ equal pieces and taking the
 * centroid rule on each: independent of the code under test.
 */
const trueError = (mesh: RecoveryMesh, field: (p: V3) => number): number => {
  let pieces: (readonly number[])[][] = [
    [0, 1, 2, 3].map((j) => [0, 1, 2, 3].map((i) => (i === j ? 1 : 0))),
  ]
  for (let level = 0; level < 4; level++) pieces = pieces.flatMap(eighths)
  const centroids = pieces.map((t) =>
    [0, 1, 2, 3].map((j) => t.reduce((s, x) => s + (x[j] ?? 0), 0) / 4),
  )
  let total = 0
  for (let e = 0; e < mesh.elements.length / 10; e++) {
    const c = [0, 1, 2, 3].map((j): V3 => {
      const n = mesh.elements[10 * e + j] ?? 0
      return [mesh.nodes[3 * n] ?? 0, mesh.nodes[3 * n + 1] ?? 0, mesh.nodes[3 * n + 2] ?? 0]
    })
    const samples = [0, 1, 2, 3].map((g) =>
      field(
        toX(
          c,
          [0, 1, 2, 3].map((j) => (j === g ? B : A)),
        ),
      ),
    )
    // The linear field through the samples, at the corners.
    const corner = [0, 1, 2, 3].map((j) =>
      samples.reduce((t, v, g) => t + (g === j ? (1 - A) / (B - A) : -A / (B - A)) * v, 0),
    )
    const volume =
      Math.abs(det(c[0] ?? [0, 0, 0], c[1] ?? [0, 0, 0], c[2] ?? [0, 0, 0], c[3] ?? [0, 0, 0])) / 6
    for (const l of centroids) {
      const linear = l.reduce((s, x, j) => s + x * (corner[j] ?? 0), 0)
      const diff = field(toX(c, l)) - linear
      total += ((volume / centroids.length) * diff * diff) / elastic().E
    }
  }
  return total
}

describe("stress recovery", () => {
  it("finds no error in a linear stress field, which the elements represent exactly", () => {
    const mesh = boxMesh(3)
    const estimate = errorEstimate(
      mesh,
      sampled(mesh, ([x, y, z]) => 5 + 2 * x - 3 * y + z),
      elastic,
    )
    expect(estimate.global).toBeLessThan(1e-9)
    expect(Math.max(...estimate.indicator)).toBeLessThan(1e-6)
  })

  it("estimates the true energy-norm error of a quadratic field within 10%", () => {
    const field = quadratic
    for (const n of [3, 5]) {
      const mesh = boxMesh(n)
      const estimate = errorEstimate(mesh, sampled(mesh, field), elastic)
      const estimated = estimate.elementError.reduce((s, x) => s + x, 0)
      const effectivity = Math.sqrt(estimated / trueError(mesh, field))
      expect(effectivity).toBeGreaterThan(0.9)
      expect(effectivity).toBeLessThan(1.1)
    }
  })

  it("lowers the error indicator's peak when the mesh is refined", () => {
    const field = quadratic
    const peak = (n: number) => {
      const mesh = boxMesh(n)
      return Math.max(...errorEstimate(mesh, sampled(mesh, field), elastic).indicator)
    }
    expect(peak(6)).toBeLessThan(0.6 * peak(3))
  })

  it("never puts the element von Mises stress below the averaged one", () => {
    const mesh = boxMesh(2)
    const ip = sampled(mesh, ([x, y, z]) => Math.sin(7 * x) + 3 * y * z)
    // Add shear that differs element to element, so averaging really mixes tensors.
    for (let i = 0; i < ip.length / 6; i++) ip[6 * i + 3] = ((i * 37) % 11) - 5
    const element = elementVonMises(mesh, ip)
    const averaged = averagedStress(mesh, ip)
    for (let n = 0; n < element.length; n++) {
      const s = (k: number) => averaged[6 * n + k] ?? 0
      const [xx, yy, zz, xy, yz, zx] = [s(0), s(1), s(2), s(3), s(4), s(5)]
      const vm = Math.sqrt(
        0.5 * ((xx - yy) ** 2 + (yy - zz) ** 2 + (zz - xx) ** 2) +
          3 * (xy ** 2 + yz ** 2 + zx ** 2),
      )
      expect(element[n]).toBeGreaterThanOrEqual(vm - 1e-9)
    }
  })

  it("averages element stresses to the nodal stress CalculiX writes", async () => {
    const mesh = boxMesh(3, [30, 6, 6])
    const x = (n: number) => mesh.nodes[3 * (mesh.elements[n] ?? 0)] ?? 0
    const atX = (value: number) =>
      Array.from({ length: mesh.nodes.length / 3 }, (_, i) => i).filter(
        (i) => Math.abs((mesh.nodes[3 * i] ?? 0) - value) < 1e-9,
      )
    // Element faces on the tip, x = 30: C3D10 local faces as their corners.
    const LOCAL = [
      [0, 1, 2],
      [0, 3, 1],
      [1, 3, 2],
      [2, 3, 0],
    ]
    const tip: [number, number][] = []
    for (let e = 0; e < mesh.elements.length / 10; e++) {
      LOCAL.forEach((corners, f) => {
        if (corners.every((j) => Math.abs(x(10 * e + j) - 30) < 1e-9)) tip.push([e, f + 1])
      })
    }
    const dir = tempDir("loadpath-stress-recovery-")
    try {
      const result = await Effect.runPromise(
        Effect.provide(
          solveLinearStatic({
            mesh,
            materials: { all: { E: 70_000, nu: 0.3, density: 2.7e-9 } },
            supports: [{ kind: "fixed", nodes: atX(0) }],
            loads: [{ kind: "faceForce", faces: tip, total: [0, 50, -100] }],
            ties: [],
            contacts: [],
            connectors: [],
            workDir: dir,
            threads: 1,
          }),
          ToolsLive,
        ),
      )
      const averaged = averagedStress(mesh, result.integrationStress)
      const scale = Math.max(...result.stress.map(Math.abs))
      const worst = Math.max(...averaged.map((s, i) => Math.abs(s - (result.stress[i] ?? 0))))
      // ccx prints 7 digits and rounds its extrapolation weights to 5.
      expect(worst / scale).toBeLessThan(1e-4)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
