import type { BodyId, FaceId, Interface, InterfaceId, ItemId, Vec3 } from "@loadpath/contracts"
import { type ElementFace, type UnzipPairs, type VolumeMesh, unzip } from "@loadpath/mesher-gmsh"
import type { ContactPair, ContactTouch } from "@loadpath/solver-calculix"
import {
  CONTACT_STUDY,
  type Connection,
  type LoadedGeometry,
  connectionsOf,
  handleOf,
} from "@loadpath/study"
import type { Study } from "@loadpath/study"

/*
 * The bodies a connection keeps apart (assemblies specs 04 and 05): free and contact pairs whose
 * meshes share nodes are unzipped after meshing, so the mesh and its cache stay a function of the
 * STEP file alone; each contact pair becomes a solver contact on its two sides' element faces;
 * after the solve, a free pair that moved into itself is measured.
 */

/** A pair set free whose meshes shared nodes: the node pairs it was unzipped into. */
export interface FreePair {
  readonly between: readonly [string, string]
  /** The two bodies' handles ("body2"), in the order of `between`, for a command. */
  readonly handles: readonly [string, string]
  readonly interface: InterfaceId
  /** (the first body's node, the other body's copy) on each shared face. */
  readonly pairs: readonly (readonly [number, number])[]
  /** The first body's element faces there, whose outward normals measure the overlap. */
  readonly faces: readonly ElementFace[]
  readonly item: ItemId | null
}

/** A contact pair as solved: the connection it comes from and its solver pair. */
export interface ContactInterface {
  readonly between: readonly [string, string]
  readonly interface: InterfaceId
  readonly item: ItemId | null
  readonly pair: ContactPair
}

export interface Separated {
  /** The unzipped mesh (the meshed one when nothing was separated). */
  readonly mesh: VolumeMesh
  readonly free: readonly FreePair[]
  readonly contacts: readonly ContactInterface[]
}

/** A side's element faces: on a shared face, that body's own; elsewhere the face's. */
const sideFaces = (mesh: VolumeMesh, faces: readonly FaceId[], body: BodyId): ElementFace[] =>
  faces.flatMap((f) => {
    const shared = mesh.bodies.interfaceSides[f]
    return [...(shared === undefined ? (mesh.faceElementFaces[f] ?? []) : (shared[body] ?? []))]
  })

/** A point or line of touch is pressed shut before the loads go on (contact.ts in the adapter). */
const touchOf = (i: Interface): ContactTouch =>
  i.shape === "point" || i.shape === "line" ? "pointOrLine" : "area"

const keptApart = (c: Connection): boolean =>
  c.kind !== null && !CONTACT_STUDY[c.kind].joins && c.status !== "unconfirmed"

/** Unzip the free and contact pairs of `study` in `mesh`, and list what each became. */
export const separateBodies = (
  study: Study,
  geometry: LoadedGeometry,
  mesh: VolumeMesh,
): Separated => {
  const apart = connectionsOf(study, geometry).filter(keptApart)
  const faces = new Set(
    apart.flatMap((c) =>
      [...c.interface.faces[0], ...c.interface.faces[1]].filter(
        (f) => mesh.bodies.interfaceSides[f] !== undefined,
      ),
    ),
  )
  const unzipped = unzip(
    mesh,
    faces,
    apart.map((c) => c.interface.bodies),
  )
  const out = unzipped.mesh
  return {
    mesh: out,
    free: apart.flatMap((c) =>
      c.kind !== null && !CONTACT_STUDY[c.kind].oneSided
        ? freePair(c, geometry, out, unzipped.pairs)
        : [],
    ),
    contacts: apart.flatMap((c): ContactInterface[] => {
      if (c.kind === null || !CONTACT_STUDY[c.kind].oneSided) return []
      const sides = [
        sideFaces(out, c.interface.faces[0], c.interface.bodies[0]),
        sideFaces(out, c.interface.faces[1], c.interface.bodies[1]),
      ] as const
      return [
        {
          between: c.between,
          interface: c.interface.id,
          item: c.item,
          pair: { sides, friction: c.friction, touch: touchOf(c.interface) },
        },
      ]
    }),
  }
}

const freePair = (
  c: Connection,
  geometry: LoadedGeometry,
  mesh: VolumeMesh,
  pairs: UnzipPairs,
): FreePair[] => {
  const shared = c.interface.faces[0].filter((f) => pairs[f] !== undefined)
  if (shared.length === 0) return []
  const first =
    mesh.bodies.ids.indexOf(c.interface.bodies[0]) <= mesh.bodies.ids.indexOf(c.interface.bodies[1])
      ? c.interface.bodies[0]
      : c.interface.bodies[1]
  const flip = first !== c.interface.bodies[0]
  const [a, b] = flip ? [c.between[1], c.between[0]] : c.between
  const [ha, hb] = c.interface.bodies.map((id) => handleOf(geometry, id))
  return [
    {
      between: [a, b],
      handles: flip ? [hb ?? "", ha ?? ""] : [ha ?? "", hb ?? ""],
      interface: c.interface.id,
      pairs: shared.flatMap((f) => pairs[f] ?? []),
      faces: sideFaces(mesh, shared, first),
      item: c.item,
    },
  ]
}

/** Each C3D10 local face's node slots: corners, then midsides (CalculiX F1..F4). */
const SLOTS = [
  [0, 1, 2, 4, 5, 6],
  [0, 3, 1, 7, 8, 4],
  [1, 3, 2, 8, 9, 5],
  [2, 3, 0, 9, 7, 6],
] as const

const at = (mesh: VolumeMesh, n: number): Vec3 => [
  mesh.nodes[3 * n] ?? 0,
  mesh.nodes[3 * n + 1] ?? 0,
  mesh.nodes[3 * n + 2] ?? 0,
]
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]

/** Outward unit normals of the side's element faces, averaged at each of their nodes. */
const nodeNormals = (mesh: VolumeMesh, faces: readonly ElementFace[]): Map<number, Vec3> => {
  const sum = new Map<number, Vec3>()
  for (const [e, f] of faces) {
    const corner = (k: number) => mesh.elements[10 * e + k] ?? 0
    const slots = SLOTS[f - 1] ?? SLOTS[0]
    const [i, j, k] = slots
    const [pa, pb, pc] = [at(mesh, corner(i)), at(mesh, corner(j)), at(mesh, corner(k))]
    let n = cross(sub(pb, pa), sub(pc, pa))
    const inner = [0, 1, 2, 3].find((s) => s !== i && s !== j && s !== k) ?? 0
    if (dot(n, sub(at(mesh, corner(inner)), pa)) > 0) n = [-n[0], -n[1], -n[2]]
    for (const s of slots) {
      const node = corner(s)
      const was = sum.get(node) ?? [0, 0, 0]
      sum.set(node, [was[0] + n[0], was[1] + n[1], was[2] + n[2]])
    }
  }
  for (const [node, v] of sum) {
    const len = Math.hypot(...v)
    sum.set(node, len > 0 ? [v[0] / len, v[1] / len, v[2] / len] : v)
  }
  return sum
}

/** Mean corner edge length of the faces, mm. */
const faceSize = (mesh: VolumeMesh, faces: readonly ElementFace[]): number => {
  let s = 0
  for (const [e, f] of faces) {
    const [i, j, k] = SLOTS[f - 1] ?? SLOTS[0]
    const c = (q: number) => at(mesh, mesh.elements[10 * e + q] ?? 0)
    s +=
      Math.hypot(...sub(c(j), c(i))) +
      Math.hypot(...sub(c(k), c(j))) +
      Math.hypot(...sub(c(i), c(k)))
  }
  return s / (3 * Math.max(1, faces.length))
}

/** How far a free pair's second body moved into the first, at its deepest node. */
export interface FreeOverlap {
  readonly pair: FreePair
  /** mm, > 0 */
  readonly depth: number
  readonly at: Vec3
  /** The depth over the local element size. */
  readonly fraction: number
}

/** Above this share of the element size the overlap is real, not round-off (spec 04 §7). */
const OVERLAP_REPORTED = 0.01

/**
 * Each free pair's overlap after loading: depth = −(u_b − u_a)·n_a over its node pairs, n_a the
 * first body's outward normal. Only pairs whose deepest point passes 1% of an element are listed.
 */
export const freeOverlaps = (
  mesh: VolumeMesh,
  free: readonly FreePair[],
  displacement: Float64Array,
): readonly FreeOverlap[] => {
  const u = (n: number): Vec3 => [
    displacement[3 * n] ?? NaN,
    displacement[3 * n + 1] ?? NaN,
    displacement[3 * n + 2] ?? NaN,
  ]
  return free.flatMap((pair) => {
    const normals = nodeNormals(mesh, pair.faces)
    let worst: { depth: number; node: number } | null = null
    for (const [a, b] of pair.pairs) {
      const n = normals.get(a)
      if (n === undefined) continue
      const depth = -dot(sub(u(b), u(a)), n)
      if (worst === null || depth > worst.depth) worst = { depth, node: a }
    }
    const h = faceSize(mesh, pair.faces)
    if (worst === null || !(worst.depth > OVERLAP_REPORTED * h)) return []
    return [{ pair, depth: worst.depth, at: at(mesh, worst.node), fraction: worst.depth / h }]
  })
}
