/*
 * What Loadpath derives from the stress at each element's integration points (ccx's `*EL PRINT S`):
 *
 * - Element stress: each element's own stress at its nodes, before averaging. ccx extrapolates the
 *   4 integration points of a C3D10 linearly to its corners, puts the mean of two corners on the
 *   edge node between them, and averages over the elements at a node (extrapolate.f); the mean of
 *   these per-element values is ccx's nodal stress.
 * - The energy-norm error estimate of Zienkiewicz and Zhu (IJNME 24 (1987) 337–357), from stresses
 *   recovered by superconvergent patches (IJNME 33 (1992) 1331–1364): around every corner node a
 *   quadratic polynomial (linear on a patch too small for one) is fitted by least squares to the
 *   integration-point stresses of the elements meeting there, and each node's recovered stress is
 *   the mean of the patch polynomials evaluated at it. The error of an element is
 *   ∫ (σ* − σ)ᵀ C⁻¹ (σ* − σ) dV, integrated exactly on straight-sided elements.
 */

/** Integration points of a C3D10 (ccx's 4-point rule); 6 stress components each. */
const POINTS = 4
const STRESS = 6
const NODES = 10

/** ccx's 4-point rule: point g sits at barycentric weight B on corner g and A on the others. */
const A = 0.138196601125011
const B = 0.585410196624968

/** C3D10 edge nodes 5–10 as the corners they join (0-based). */
const EDGES: readonly (readonly [number, number])[] = [
  [0, 1],
  [1, 2],
  [2, 0],
  [0, 3],
  [1, 3],
  [2, 3],
]

/** ∫ Nₘ Nₙ dV of a straight-sided C3D10, in units of V/420 (`m` and `n` in ccx node order). */
const sharedCorners = (m: number, n: number): number => {
  const [a, b] = EDGES[m - 4] ?? [0, 0]
  const [c, d] = EDGES[n - 4] ?? [0, 0]
  return [a, b].filter((x) => x === c || x === d).length
}

const MASS: readonly (readonly number[])[] = (() => {
  return Array.from({ length: NODES }, (_row, m) =>
    Array.from({ length: NODES }, (_col, n) => {
      if (m < 4 && n < 4) return m === n ? 6 : 1
      if (m >= 4 && n >= 4) return m === n ? 32 : sharedCorners(m, n) === 1 ? 16 : 8
      const [corner, edge] = m < 4 ? [m, n] : [n, m]
      const [a, b] = EDGES[edge - 4] ?? [-1, -1]
      return a === corner || b === corner ? -4 : -6
    }),
  )
})()

/** The mesh as the recovery reads it: xyz per node, 10 node indices per C3D10 element. */
export interface RecoveryMesh {
  readonly nodes: Float64Array
  readonly elements: Uint32Array
}

/** Isotropic linear elasticity: E (MPa) and Poisson's ratio. */
export interface Elasticity {
  readonly E: number
  readonly nu: number
}

/** Corner `j` of a linear field known at the 4 integration points: the inverse of their weights. */
const EXTRAPOLATE_SELF = (1 - A) / (B - A)
const EXTRAPOLATE_OTHER = -A / (B - A)

/**
 * One element's stress at its 10 nodes (60 values, xx yy zz xy yz zx per node) from the stress at
 * its 4 integration points (`ip`, 24 values from `offset`), as ccx extrapolates it.
 */
const elementNodalStress = (ip: Float64Array, offset: number, out: Float64Array): void => {
  for (let j = 0; j < POINTS; j++) {
    for (let k = 0; k < STRESS; k++) {
      let s = 0
      for (let g = 0; g < POINTS; g++) {
        s += (g === j ? EXTRAPOLATE_SELF : EXTRAPOLATE_OTHER) * (ip[offset + STRESS * g + k] ?? 0)
      }
      out[STRESS * j + k] = s
    }
  }
  EDGES.forEach(([a, b], e) => {
    for (let k = 0; k < STRESS; k++) {
      out[STRESS * (4 + e) + k] = ((out[STRESS * a + k] ?? 0) + (out[STRESS * b + k] ?? 0)) / 2
    }
  })
}

/** The von Mises stress of the 6 components at offset `o` of `s`. */
export const vonMisesOf = (s: Float64Array, o: number): number => {
  const at = (k: number) => s[o + k] ?? 0
  const [xx, yy, zz, xy, yz, zx] = [at(0), at(1), at(2), at(3), at(4), at(5)] as const
  return Math.sqrt(
    0.5 * ((xx - yy) ** 2 + (yy - zz) ** 2 + (zz - xx) ** 2) + 3 * (xy ** 2 + yz ** 2 + zx ** 2),
  )
}

/**
 * Element (unaveraged) von Mises stress per node: the largest over the elements meeting at the
 * node of the von Mises stress of that element's own stress there. Von Mises is convex in the
 * stress, so this is never below the von Mises stress of the averaged tensor.
 */
export const elementVonMises = (
  mesh: RecoveryMesh,
  integrationStress: Float64Array,
): Float64Array => {
  const out = new Float64Array(mesh.nodes.length / 3)
  const nodal = new Float64Array(STRESS * NODES)
  const elements = mesh.elements.length / NODES
  for (let e = 0; e < elements; e++) {
    elementNodalStress(integrationStress, STRESS * POINTS * e, nodal)
    for (let j = 0; j < NODES; j++) {
      const n = mesh.elements[NODES * e + j] ?? 0
      out[n] = Math.max(out[n] ?? 0, vonMisesOf(nodal, STRESS * j))
    }
  }
  return out
}

/**
 * The mean over elements of their own nodal stress: ccx's averaged nodal stress (6 per node).
 * `within` limits it to some elements (one body's), so stress is not averaged across a
 * bimaterial interface; a node no such element touches is 0.
 */
export const averagedStress = (
  mesh: RecoveryMesh,
  integrationStress: Float64Array,
  within: (element: number) => boolean = () => true,
): Float64Array => {
  const nodeCount = mesh.nodes.length / 3
  const sum = new Float64Array(STRESS * nodeCount)
  const count = new Uint32Array(nodeCount)
  const nodal = new Float64Array(STRESS * NODES)
  for (let e = 0; e < mesh.elements.length / NODES; e++) {
    if (!within(e)) continue
    elementNodalStress(integrationStress, STRESS * POINTS * e, nodal)
    for (let j = 0; j < NODES; j++) {
      const n = mesh.elements[NODES * e + j] ?? 0
      count[n] = (count[n] ?? 0) + 1
      for (let k = 0; k < STRESS; k++) {
        sum[STRESS * n + k] = (sum[STRESS * n + k] ?? 0) + (nodal[STRESS * j + k] ?? 0)
      }
    }
  }
  return sum.map((s, i) => s / Math.max(1, count[Math.floor(i / STRESS)] ?? 0))
}

// ---------------------------------------------------------------------------------------------
// Geometry of a C3D10 at its integration points

/** dλᵢ/dξ_k: λ0 = 1 − ξ − η − ζ, λk = k-th natural coordinate. */
const dl = (i: number, k: number) => (i === 0 ? -1 : i === k + 1 ? 1 : 0)

/** dN/dξ, dN/dη, dN/dζ of the 10 shape functions at barycentric (l0, l1, l2, l3). */
const shapeDerivatives = (l: readonly number[]): number[][] => {
  return [0, 1, 2].map((k) => [
    ...[0, 1, 2, 3].map((i) => (4 * (l[i] ?? 0) - 1) * dl(i, k)),
    ...EDGES.map(([a, b]) => 4 * ((l[b] ?? 0) * dl(a, k) + (l[a] ?? 0) * dl(b, k))),
  ])
}

const shapeValues = (l: readonly number[]): number[] => [
  ...[0, 1, 2, 3].map((i) => (l[i] ?? 0) * (2 * (l[i] ?? 0) - 1)),
  ...EDGES.map(([a, b]) => 4 * (l[a] ?? 0) * (l[b] ?? 0)),
]

const POINT_BARYCENTRIC = [0, 1, 2, 3].map((g) => [0, 1, 2, 3].map((i) => (i === g ? B : A)))
const POINT_SHAPES = POINT_BARYCENTRIC.map(shapeValues)
/** dN/dξ at each integration point: [point][ξ, η, ζ][node]. */
export const POINT_DERIVATIVES = POINT_BARYCENTRIC.map(shapeDerivatives)
/** Each point's weight in ccx's rule (they sum to 1/6, the reference tetrahedron's volume). */
export const POINT_WEIGHT = 1 / 24

/** Volume of element `e` by the 4-point rule (exact for straight sides). */
const elementVolume = (mesh: RecoveryMesh, e: number): number => {
  let volume = 0
  for (const dN of POINT_DERIVATIVES) {
    const J = [0, 1, 2].map((k) =>
      [0, 1, 2].map((c) => {
        let s = 0
        for (let n = 0; n < NODES; n++) {
          s += (dN[k]?.[n] ?? 0) * (mesh.nodes[3 * (mesh.elements[NODES * e + n] ?? 0) + c] ?? 0)
        }
        return s
      }),
    )
    const [r0 = [], r1 = [], r2 = []] = J
    const det =
      (r0[0] ?? 0) * ((r1[1] ?? 0) * (r2[2] ?? 0) - (r1[2] ?? 0) * (r2[1] ?? 0)) -
      (r0[1] ?? 0) * ((r1[0] ?? 0) * (r2[2] ?? 0) - (r1[2] ?? 0) * (r2[0] ?? 0)) +
      (r0[2] ?? 0) * ((r1[0] ?? 0) * (r2[1] ?? 0) - (r1[1] ?? 0) * (r2[0] ?? 0))
    volume += POINT_WEIGHT * det
  }
  return volume
}

// ---------------------------------------------------------------------------------------------
// Superconvergent patch recovery

/** 1, x, y, z, then x², y², z², xy, yz, zx for a quadratic fit. */
const monomials = (s: readonly [number, number, number], terms: number, out: Float64Array) => {
  const [x, y, z] = s
  out[0] = 1
  out[1] = x
  out[2] = y
  out[3] = z
  if (terms === 10) {
    out[4] = x * x
    out[5] = y * y
    out[6] = z * z
    out[7] = x * y
    out[8] = y * z
    out[9] = z * x
  }
}

/** A patch needs this many elements (4 points each) before a quadratic is fitted to it. */
const QUADRATIC_PATCH = 4
/** A Cholesky pivot below this share of the largest diagonal means the fit is not determined. */
const PIVOT_LIMIT = 1e-10

/** Solve the symmetric positive system A x = b (in place, `n`×`n`, `rhs` columns); false if singular. */
const choleskySolve = (a: Float64Array, b: Float64Array, n: number, rhs: number): boolean => {
  let largest = 0
  for (let i = 0; i < n; i++) largest = Math.max(largest, a[i * n + i] ?? 0)
  for (let j = 0; j < n; j++) {
    let d = a[j * n + j] ?? 0
    for (let k = 0; k < j; k++) d -= (a[j * n + k] ?? 0) ** 2
    if (!(d > PIVOT_LIMIT * largest)) return false
    const l = Math.sqrt(d)
    a[j * n + j] = l
    for (let i = j + 1; i < n; i++) {
      let s = a[i * n + j] ?? 0
      for (let k = 0; k < j; k++) s -= (a[i * n + k] ?? 0) * (a[j * n + k] ?? 0)
      a[i * n + j] = s / l
    }
  }
  for (let c = 0; c < rhs; c++) {
    for (let i = 0; i < n; i++) {
      let s = b[i * rhs + c] ?? 0
      for (let k = 0; k < i; k++) s -= (a[i * n + k] ?? 0) * (b[k * rhs + c] ?? 0)
      b[i * rhs + c] = s / (a[i * n + i] ?? 1)
    }
    for (let i = n - 1; i >= 0; i--) {
      let s = b[i * rhs + c] ?? 0
      for (let k = i + 1; k < n; k++) s -= (a[k * n + i] ?? 0) * (b[k * rhs + c] ?? 0)
      b[i * rhs + c] = s / (a[i * n + i] ?? 1)
    }
  }
  return true
}

/** Elements meeting at each corner node, as offsets into one list. */
const cornerPatches = (mesh: RecoveryMesh) => {
  const nodeCount = mesh.nodes.length / 3
  const elements = mesh.elements.length / NODES
  const start = new Uint32Array(nodeCount + 1)
  for (let e = 0; e < elements; e++) {
    for (let j = 0; j < 4; j++) {
      const n = mesh.elements[NODES * e + j] ?? 0
      start[n + 1] = (start[n + 1] ?? 0) + 1
    }
  }
  for (let n = 0; n < nodeCount; n++) start[n + 1] = (start[n + 1] ?? 0) + (start[n] ?? 0)
  const fill = start.slice(0, nodeCount)
  const list = new Uint32Array(start[nodeCount] ?? 0)
  for (let e = 0; e < elements; e++) {
    for (let j = 0; j < 4; j++) {
      const n = mesh.elements[NODES * e + j] ?? 0
      list[fill[n] ?? 0] = e
      fill[n] = (fill[n] ?? 0) + 1
    }
  }
  return { start, list }
}

/** C3D10 faces as their 3 corners (0-based), ccx order. */
const FACES = [
  [0, 1, 2],
  [0, 3, 1],
  [1, 3, 2],
  [2, 3, 0],
] as const

/** 1 for every corner node on the outer surface (on a face only one element has). */
const surfaceCorners = (mesh: RecoveryMesh): Uint8Array => {
  const seen = new Map<string, number>()
  const elements = mesh.elements.length / NODES
  for (let e = 0; e < elements; e++) {
    for (const face of FACES) {
      const key = face
        .map((j) => mesh.elements[NODES * e + j] ?? 0)
        .toSorted((a, b) => a - b)
        .join(",")
      seen.set(key, (seen.get(key) ?? 0) + 1)
    }
  }
  const out = new Uint8Array(mesh.nodes.length / 3)
  for (const [key, count] of seen) {
    if (count === 1) for (const n of key.split(",")) out[Number(n)] = 1
  }
  return out
}

/** Where each integration point is: 12 per element. */
const pointPositions = (mesh: RecoveryMesh): Float64Array => {
  const elements = mesh.elements.length / NODES
  const out = new Float64Array(3 * POINTS * elements)
  for (let e = 0; e < elements; e++) {
    POINT_SHAPES.forEach((N, g) => {
      for (let n = 0; n < NODES; n++) {
        const node = mesh.elements[NODES * e + n] ?? 0
        for (let c = 0; c < 3; c++) {
          const i = 3 * (POINTS * e + g) + c
          out[i] = (out[i] ?? 0) + (N[n] ?? 0) * (mesh.nodes[3 * node + c] ?? 0)
        }
      }
    })
  }
  return out
}

/** The recovered stress σ* at every node (6 per node). */
const recoveredStress = (mesh: RecoveryMesh, integrationStress: Float64Array): Float64Array => {
  const nodeCount = mesh.nodes.length / 3
  const sum = new Float64Array(STRESS * nodeCount)
  const count = new Uint32Array(nodeCount)
  const points = pointPositions(mesh)
  const { start, list } = cornerPatches(mesh)
  const p = new Float64Array(10)
  const normal = new Float64Array(100)
  const rhs = new Float64Array(10 * STRESS)
  const seen = new Int32Array(nodeCount).fill(-1)
  const surface = surfaceCorners(mesh)
  /**
   * The elements a corner's polynomial is fitted to: those meeting at it, and also their
   * neighbours across every corner when the node is on the surface or has fewer than
   * `QUADRATIC_PATCH` elements, so the fit is not extrapolated from one side of a thin ring.
   */
  const patchElements = (from: number, to: number, onSurface: boolean): readonly number[] => {
    const ring = Array.from(list.subarray(from, to))
    if (!onSurface && ring.length >= QUADRATIC_PATCH) return ring
    const wider = new Set(ring)
    for (const e of ring) {
      for (let j = 0; j < 4; j++) {
        const n = mesh.elements[NODES * e + j] ?? 0
        for (let i = start[n] ?? 0; i < (start[n + 1] ?? 0); i++) wider.add(list[i] ?? 0)
      }
    }
    return [...wider]
  }
  for (let base = 0; base < nodeCount; base++) {
    const from = start[base] ?? 0
    const to = start[base + 1] ?? 0
    if (to === from) continue
    const fitted = patchElements(from, to, surface[base] === 1)
    const centre = [0, 1, 2].map((c) => mesh.nodes[3 * base + c] ?? 0)
    let h = 0
    for (const e of fitted) {
      for (let g = 0; g < POINTS; g++) {
        const o = 3 * (POINTS * e + g)
        h = Math.max(
          h,
          Math.hypot(
            (points[o] ?? 0) - (centre[0] ?? 0),
            (points[o + 1] ?? 0) - (centre[1] ?? 0),
            (points[o + 2] ?? 0) - (centre[2] ?? 0),
          ),
        )
      }
    }
    const local = (x: number, y: number, z: number): [number, number, number] => [
      (x - (centre[0] ?? 0)) / h,
      (y - (centre[1] ?? 0)) / h,
      (z - (centre[2] ?? 0)) / h,
    ]
    const fit = (terms: number): boolean => {
      normal.fill(0)
      rhs.fill(0)
      for (const e of fitted) {
        for (let g = 0; g < POINTS; g++) {
          const o = 3 * (POINTS * e + g)
          monomials(local(points[o] ?? 0, points[o + 1] ?? 0, points[o + 2] ?? 0), terms, p)
          const so = STRESS * (POINTS * e + g)
          for (let r = 0; r < terms; r++) {
            for (let c = 0; c < terms; c++) {
              normal[r * terms + c] = (normal[r * terms + c] ?? 0) + (p[r] ?? 0) * (p[c] ?? 0)
            }
            for (let k = 0; k < STRESS; k++) {
              rhs[r * STRESS + k] =
                (rhs[r * STRESS + k] ?? 0) + (p[r] ?? 0) * (integrationStress[so + k] ?? 0)
            }
          }
        }
      }
      return choleskySolve(normal, rhs, terms, STRESS)
    }
    const terms = fitted.length >= QUADRATIC_PATCH && fit(10) ? 10 : fit(4) ? 4 : 0
    if (terms === 0) continue
    // Evaluate the patch polynomial where it interpolates rather than extrapolates: at its own
    // corner node and at the edge nodes next to it, once each.
    for (let i = from; i < to; i++) {
      const e = list[i] ?? 0
      let own = 0
      while (own < 4 && mesh.elements[NODES * e + own] !== base) own++
      for (let j = 0; j < NODES; j++) {
        const [a, b] = EDGES[j - 4] ?? [j, j]
        if (a !== own && b !== own) continue
        const n = mesh.elements[NODES * e + j] ?? 0
        if (seen[n] === base) continue
        seen[n] = base
        monomials(
          local(mesh.nodes[3 * n] ?? 0, mesh.nodes[3 * n + 1] ?? 0, mesh.nodes[3 * n + 2] ?? 0),
          terms,
          p,
        )
        count[n] = (count[n] ?? 0) + 1
        for (let k = 0; k < STRESS; k++) {
          let s = 0
          for (let r = 0; r < terms; r++) s += (p[r] ?? 0) * (rhs[r * STRESS + k] ?? 0)
          sum[STRESS * n + k] = (sum[STRESS * n + k] ?? 0) + s
        }
      }
    }
  }
  return sum.map((s, i) => s / Math.max(1, count[Math.floor(i / STRESS)] ?? 0))
}

// ---------------------------------------------------------------------------------------------
// The energy-norm error

/** aᵀ C⁻¹ b for stresses a, b (xx yy zz xy yz zx): the strain energy product, MPa. */
const complianceProduct = (
  a: Float64Array,
  ao: number,
  b: Float64Array,
  bo: number,
  { E, nu }: Elasticity,
): number => {
  let normal = 0
  let shear = 0
  for (let k = 0; k < 3; k++) normal += (a[ao + k] ?? 0) * (b[bo + k] ?? 0)
  for (let k = 3; k < 6; k++) shear += (a[ao + k] ?? 0) * (b[bo + k] ?? 0)
  const trA = (a[ao] ?? 0) + (a[ao + 1] ?? 0) + (a[ao + 2] ?? 0)
  const trB = (b[bo] ?? 0) + (b[bo + 1] ?? 0) + (b[bo + 2] ?? 0)
  return ((1 + nu) * (normal + 2 * shear) - nu * trA * trB) / E
}

/** ∫ fᵀ C⁻¹ f dV over one element, for f given at its 10 nodes (60 values). */
const elementEnergy = (f: Float64Array, volume: number, elasticity: Elasticity): number => {
  let s = 0
  for (let m = 0; m < NODES; m++) {
    for (let n = 0; n < NODES; n++) {
      s += (MASS[m]?.[n] ?? 0) * complianceProduct(f, STRESS * m, f, STRESS * n, elasticity)
    }
  }
  return (s * volume) / 420
}

export interface ErrorEstimate {
  /**
   * Per node, the relative error indicator: the root-mean-square energy-norm error over the
   * elements at the node, divided by the root-mean-square energy norm of the whole part's
   * stress. 0.1 means the stress there is uncertain by about a tenth of the part's typical stress.
   */
  readonly indicator: Float64Array
  /** ‖e‖ / √(‖u‖² + ‖e‖²) over the whole part (Zienkiewicz and Zhu's η), 0 to 1. */
  readonly global: number
  /** Per element: ∫ (σ* − σ)ᵀ C⁻¹ (σ* − σ) dV, N·mm. */
  readonly elementError: Float64Array
}

/** The Zienkiewicz–Zhu error estimate of a solved C3D10 mesh. */
export const errorEstimate = (
  mesh: RecoveryMesh,
  integrationStress: Float64Array,
  /** Element `e`'s elasticity (each body its own). */
  elasticityOf: (element: number) => Elasticity,
): ErrorEstimate => {
  const nodeCount = mesh.nodes.length / 3
  const elements = mesh.elements.length / NODES
  const recovered = recoveredStress(mesh, integrationStress)
  const own = new Float64Array(STRESS * NODES)
  const difference = new Float64Array(STRESS * NODES)
  const elementError = new Float64Array(elements)
  const volume = new Float64Array(elements)
  let energy = 0
  let errorEnergy = 0
  let total = 0
  for (let e = 0; e < elements; e++) {
    elementNodalStress(integrationStress, STRESS * POINTS * e, own)
    for (let j = 0; j < NODES; j++) {
      const n = mesh.elements[NODES * e + j] ?? 0
      for (let k = 0; k < STRESS; k++) {
        difference[STRESS * j + k] = (recovered[STRESS * n + k] ?? 0) - (own[STRESS * j + k] ?? 0)
      }
    }
    const v = elementVolume(mesh, e)
    volume[e] = v
    total += v
    const elasticity = elasticityOf(e)
    energy += elementEnergy(own, v, elasticity)
    const err = elementEnergy(difference, v, elasticity)
    elementError[e] = err
    errorEnergy += err
  }
  // Over each corner node's patch (every element meeting there), then the mean of the two corners
  // on each edge node: a density over a single small element at a boundary is noise.
  const errorAt = new Float64Array(nodeCount)
  const volumeAt = new Float64Array(nodeCount)
  for (let e = 0; e < elements; e++) {
    for (let j = 0; j < 4; j++) {
      const n = mesh.elements[NODES * e + j] ?? 0
      errorAt[n] = (errorAt[n] ?? 0) + (elementError[e] ?? 0)
      volumeAt[n] = (volumeAt[n] ?? 0) + (volume[e] ?? 0)
    }
  }
  const meanEnergy = total > 0 ? energy / total : 0
  const indicator = errorAt.map((err, n) => {
    const v = volumeAt[n] ?? 0
    return meanEnergy > 0 && v > 0 ? Math.sqrt(err / v / meanEnergy) : 0
  })
  for (let e = 0; e < elements; e++) {
    EDGES.forEach(([a, b], k) => {
      const corner = (j: number) => indicator[mesh.elements[NODES * e + j] ?? 0] ?? 0
      indicator[mesh.elements[NODES * e + 4 + k] ?? 0] = (corner(a) + corner(b)) / 2
    })
  }
  const both = energy + errorEnergy
  return { indicator, global: both > 0 ? Math.sqrt(errorEnergy / both) : 0, elementError }
}
