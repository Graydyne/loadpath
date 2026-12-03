import {
  type FaceInfo,
  type Vec3,
  add,
  cross,
  dot,
  normalise,
  scale,
  sub,
  vecLength,
} from "@loadpath/contracts"
import type { CylinderFace, PlaneFace, SupportGeometry } from "./support-geometry"

/*
 * Rigid-body analysis of supports. A rigid motion is u(x) = t + ω × (x − c). A support stops
 * motion along unit direction n at point p: n · u(p) = 0, a linear row [n, (p − c) × n] in the six
 * unknowns (t, ω). The supports hold the body when those rows have rank 6; otherwise the null
 * space is the set of motions nothing resists.
 */

type Row = readonly [number, number, number, number, number, number]

/** One face a support holds, shaped by {@link SupportGeometry}. */
export type HeldFace =
  | { readonly kind: "fixed"; readonly face: FaceInfo }
  | { readonly kind: "pinned"; readonly face: FaceInfo; readonly cylinder: CylinderFace }
  | { readonly kind: "sliding"; readonly face: FaceInfo; readonly plane: PlaneFace }

/** The faces a support holds, one entry per face. */
export const heldFaces = (g: SupportGeometry): readonly HeldFace[] => {
  switch (g.kind) {
    case "fixed":
      return g.faces.map((face) => ({ kind: "fixed", face }))
    case "pinned":
      return g.members.flatMap((m) =>
        m.faces.map((cylinder) => ({ kind: "pinned" as const, face: cylinder.face, cylinder })),
      )
    case "sliding":
      return g.planes.flatMap((p) =>
        p.faces.map((plane) => ({ kind: "sliding" as const, face: plane.face, plane })),
      )
  }
}

export type FreeMotion =
  | { readonly kind: "translation"; readonly direction: Vec3 }
  | { readonly kind: "rotation"; readonly axis: Vec3; readonly through: Vec3 }

const AXES: readonly Vec3[] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]

const perpendicularBasis = (a: Vec3): readonly [Vec3, Vec3] => {
  const helper: Vec3 = Math.abs(a[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
  const e1 = normalise(cross(a, helper)) ?? [1, 0, 0]
  return [e1, cross(a, e1)]
}

const boxCorners = (face: FaceInfo): readonly Vec3[] => {
  const { min, max } = face.bbox
  return [0, 1, 2, 3, 4, 5, 6, 7].map((i): Vec3 => [
    i & 1 ? max[0] : min[0],
    i & 2 ? max[1] : min[1],
    i & 4 ? max[2] : min[2],
  ])
}

/** Sample points on a cylindrical face, keeping those inside its bbox (partial cylinders). */
const cylinderPoints = ({ face, axis: { origin, direction: axis }, radius }: CylinderFace) => {
  const [e1, e2] = perpendicularBasis(axis)
  const along = dot(sub(face.centroid, origin), axis)
  const centre = add(origin, scale(axis, along))
  const halfLength = Math.max(...boxCorners(face).map((p) => Math.abs(dot(sub(p, centre), axis))))
  const tol = 1e-6 + 1e-3 * radius
  const inBox = (p: Vec3) =>
    [0, 1, 2].every(
      (i) =>
        (p[i] ?? 0) >= (face.bbox.min[i] ?? 0) - tol &&
        (p[i] ?? 0) <= (face.bbox.max[i] ?? 0) + tol,
    )
  return [-1, 1].flatMap((s) =>
    [0, 1, 2, 3, 4, 5, 6, 7].flatMap((k) => {
      const angle = (k * Math.PI) / 4
      const radial = add(scale(e1, Math.cos(angle)), scale(e2, Math.sin(angle)))
      const p = add(add(centre, scale(axis, s * halfLength * 0.9)), scale(radial, radius))
      return inBox(p) ? [{ p, radial }] : []
    }),
  )
}

const rowsFor = (held: HeldFace, centre: Vec3, length: number): readonly Row[] => {
  const row = (p: Vec3, n: Vec3): Row => {
    const m = cross(scale(sub(p, centre), 1 / length), n)
    return [n[0], n[1], n[2], m[0], m[1], m[2]]
  }
  const corners = [...boxCorners(held.face), held.face.centroid]
  switch (held.kind) {
    case "fixed":
      return corners.flatMap((p) => AXES.map((n) => row(p, n)))
    case "pinned":
      return cylinderPoints(held.cylinder).flatMap(({ p, radial }) => [
        row(p, radial),
        row(p, held.cylinder.axis.direction),
      ])
    case "sliding":
      return corners.map((p) => row(p, held.plane.normal))
  }
}

const EPS = 1e-8

/** Null space of the rows (Gaussian elimination with partial pivoting). */
const nullSpace = (rows: readonly Row[]): readonly Row[] => {
  const m = rows.map((r) => [...r])
  const pivotCols: number[] = []
  let rank = 0
  for (let col = 0; col < 6 && rank < m.length; col++) {
    let best = rank
    for (let r = rank + 1; r < m.length; r++) {
      if (Math.abs(m[r]?.[col] ?? 0) > Math.abs(m[best]?.[col] ?? 0)) best = r
    }
    const pivotRow = m[best]
    if (pivotRow === undefined || Math.abs(pivotRow[col] ?? 0) < EPS) continue
    const current = m[rank]
    if (current === undefined) continue
    m[rank] = pivotRow
    m[best] = current
    const p = m[rank] ?? []
    const pv = p[col] ?? 1
    for (let c = 0; c < 6; c++) p[c] = (p[c] ?? 0) / pv
    for (let r = 0; r < m.length; r++) {
      const target = m[r]
      if (r === rank || target === undefined) continue
      const factor = target[col] ?? 0
      if (factor !== 0)
        for (let c = 0; c < 6; c++) target[c] = (target[c] ?? 0) - factor * (p[c] ?? 0)
    }
    pivotCols.push(col)
    rank++
  }
  const free = [0, 1, 2, 3, 4, 5].filter((c) => !pivotCols.includes(c))
  return free.map((f) => {
    const v = [0, 0, 0, 0, 0, 0]
    v[f] = 1
    pivotCols.forEach((pc, i) => {
      v[pc] = -(m[i]?.[f] ?? 0)
    })
    return [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0, v[3] ?? 0, v[4] ?? 0, v[5] ?? 0] as const
  })
}

const describeMotion = (v: Row, centre: Vec3, length: number): FreeMotion => {
  const t: Vec3 = [v[0], v[1], v[2]]
  // Rotation columns were scaled by 1/length; undo to get ω in rad per unit motion.
  const omega: Vec3 = [v[3] / length, v[4] / length, v[5] / length]
  const w = vecLength(omega)
  if (w * length < 1e-6 * Math.max(vecLength(t), 1e-12)) {
    return { kind: "translation", direction: normalise(t) ?? [1, 0, 0] }
  }
  const axis = normalise(omega) ?? [0, 0, 1]
  // u(x) = t + ω × (x − c); the axis passes through c + (ω × t) / |ω|².
  const through = add(centre, scale(cross(omega, t), 1 / (w * w)))
  return { kind: "rotation", axis, through }
}

/**
 * The rigid motions the supports leave free. Empty means the supports hold the body.
 * `centre` and `length` set the frame (use the body centroid and bbox diagonal).
 */
export const freeMotions = (
  supports: readonly HeldFace[],
  centre: Vec3,
  length: number,
): readonly FreeMotion[] => {
  const scaleLength = length > 0 ? length : 1
  const rows = supports.flatMap((s) => rowsFor(s, centre, scaleLength))
  return nullSpace(rows).map((v) => describeMotion(v, centre, scaleLength))
}
