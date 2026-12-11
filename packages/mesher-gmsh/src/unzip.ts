import { BodyIdSchema, FaceIdSchema } from "@loadpath/contracts"
import type { BodyId, ElementFace, FaceId, VolumeMesh } from "./types.ts"

/*
 * Node unzipping (docs/specs/assemblies/04-free-pairs.md §5). The mesh is a function of the STEP
 * file alone: bodies that touch share the nodes of the faces they meet on. A pair set free or to
 * contact is separated afterwards by giving each side its own copy of those nodes, so face ids,
 * named sets and the mesh cache never change with a connection setting.
 */

/** Node slots of each C3D10 local face, corners then midsides (CalculiX F1..F4). */
const FACE_SLOTS = [
  [0, 1, 2, 4, 5, 6],
  [0, 3, 1, 7, 8, 4],
  [1, 3, 2, 8, 9, 5],
  [2, 3, 0, 9, 7, 6],
] as const

const faceNodes = (elements: Uint32Array, [e, f]: ElementFace): number[] =>
  (FACE_SLOTS[f - 1] ?? []).map((slot) => elements[10 * e + slot] ?? 0)

/** Each separated interface face's node pairs: (the first side's node, the other side's copy). */
export type UnzipPairs = Readonly<Record<FaceId, readonly (readonly [number, number])[]>>

export interface Unzipped {
  readonly mesh: VolumeMesh
  readonly pairs: UnzipPairs
}

/**
 * Duplicate the nodes of the `separate` interfaces so each side has its own. A node shared by the
 * elements of several bodies is split into one copy per group of bodies still joined at it: two
 * bodies stay on one copy when an interface face between them that is not separated passes
 * through the node. The body listed first keeps the original node. Unzipping nothing returns the
 * same mesh object.
 */
export const unzip = (
  mesh: VolumeMesh,
  separate: ReadonlySet<FaceId>,
  /** Body pairs to part wherever they share a node with no face between them (a point contact). */
  apart: readonly (readonly [BodyId, BodyId])[] = [],
): Unzipped => {
  const sides = mesh.bodies.interfaceSides
  const faces = Object.keys(sides).map((k) => FaceIdSchema.make(k))
  const cut = faces.filter((f) => separate.has(f))
  const bodyIndex = new Map(mesh.bodies.ids.map((id, i) => [id, i] as const))
  const { elementBody } = mesh.bodies
  const apartIndex = apart.flatMap(([a, b]) => {
    const [i, j] = [bodyIndex.get(a), bodyIndex.get(b)]
    return i === undefined || j === undefined ? [] : [[i, j] as const]
  })
  if (cut.length === 0 && apartIndex.length === 0) return { mesh, pairs: {} }
  /** Each interface face's two bodies (indices) and its nodes. */
  const meet = faces.map((f) => {
    const bySide = sides[f] ?? {}
    const bodies = Object.keys(bySide).map((id) => bodyIndex.get(BodyIdSchema.make(id)) ?? -1)
    const nodes = new Set(
      Object.values(bySide).flatMap((efs) =>
        (efs ?? []).flatMap((ef) => faceNodes(mesh.elements, ef)),
      ),
    )
    return { face: f, bodies, nodes, separated: separate.has(f) }
  })
  const split = new Set(meet.filter((m) => m.separated).flatMap((m) => [...m.nodes]))
  const elementCount = mesh.elements.length / 10
  if (apartIndex.length > 0) {
    // Nodes both bodies of an apart pair use: a vertex or an edge they meet at.
    const bodiesAt = new Map<number, Set<number>>()
    for (let e = 0; e < elementCount; e++)
      for (let k = 0; k < 10; k++) {
        const n = mesh.elements[10 * e + k] ?? 0
        const set = bodiesAt.get(n)
        if (set === undefined) bodiesAt.set(n, new Set([elementBody[e] ?? 0]))
        else set.add(elementBody[e] ?? 0)
      }
    for (const [n, set] of bodiesAt)
      if (set.size > 1 && apartIndex.some(([a, b]) => set.has(a) && set.has(b))) split.add(n)
  }
  if (split.size === 0) return { mesh, pairs: {} }

  // The bodies whose elements use each node to split.
  const usedBy = new Map<number, Set<number>>()
  for (let e = 0; e < elementCount; e++)
    for (let k = 0; k < 10; k++) {
      const n = mesh.elements[10 * e + k] ?? 0
      if (!split.has(n)) continue
      const set = usedBy.get(n) ?? new Set<number>()
      set.add(elementBody[e] ?? 0)
      usedBy.set(n, set)
    }
  // Body pairs joined at each node by an interface that stays shared.
  const joinedAt = new Map<number, [number, number][]>()
  for (const m of meet) {
    if (m.separated) continue
    const [a = -1, b = -1] = m.bodies
    for (const n of m.nodes) if (split.has(n)) joinedAt.set(n, [...(joinedAt.get(n) ?? []), [a, b]])
  }

  const coordinates = Array.from(mesh.nodes)
  /** For a split node, the node each body uses. */
  const copyOf = new Map<number, Map<number, number>>()
  for (const n of [...split].toSorted((a, b) => a - b)) {
    const bodies = [...(usedBy.get(n) ?? [])].toSorted((a, b) => a - b)
    const group = new Map(bodies.map((b) => [b, b] as const))
    const root = (b: number): number => {
      let r = b
      while (group.get(r) !== r) r = group.get(r) ?? r
      return r
    }
    for (const [a, b] of joinedAt.get(n) ?? []) {
      if (!group.has(a) || !group.has(b)) continue
      const [ra, rb] = [root(a), root(b)]
      if (ra !== rb) group.set(Math.max(ra, rb), Math.min(ra, rb))
    }
    const nodeOfRoot = new Map<number, number>()
    const perBody = new Map<number, number>()
    for (const b of bodies) {
      const r = root(b)
      let node = nodeOfRoot.get(r)
      if (node === undefined) {
        if (nodeOfRoot.size === 0) node = n
        else {
          node = coordinates.length / 3
          coordinates.push(
            mesh.nodes[3 * n] ?? 0,
            mesh.nodes[3 * n + 1] ?? 0,
            mesh.nodes[3 * n + 2] ?? 0,
          )
        }
        nodeOfRoot.set(r, node)
      }
      perBody.set(b, node)
    }
    copyOf.set(n, perBody)
  }

  const elements = Uint32Array.from(mesh.elements)
  for (let e = 0; e < elementCount; e++) {
    const b = elementBody[e] ?? 0
    for (let k = 0; k < 10; k++) {
      const n = elements[10 * e + k] ?? 0
      const to = copyOf.get(n)?.get(b)
      if (to !== undefined) elements[10 * e + k] = to
    }
  }

  // Every face's nodes again from its element faces, so each side names its own copies.
  const touched = new Set(copyOf.keys())
  const faceNodeSets: Record<FaceId, readonly number[]> = { ...mesh.faceNodeSets }
  for (const [key, efs] of Object.entries(mesh.faceElementFaces)) {
    const f = FaceIdSchema.make(key)
    if (!(mesh.faceNodeSets[f] ?? []).some((n) => touched.has(n))) continue
    faceNodeSets[f] = [...new Set(efs.flatMap((ef) => faceNodes(elements, ef)))].toSorted(
      (a, b) => a - b,
    )
  }

  // Both sides of a separated face are now outer surfaces of their bodies.
  const skin = Array.from(mesh.surfaceTriangles)
  const pairs: Record<FaceId, (readonly [number, number])[]> = {}
  const nodes = Float64Array.from(coordinates)
  for (const m of meet) {
    if (!m.separated) continue
    for (const efs of Object.values(sides[m.face] ?? {}))
      for (const ef of efs ?? []) for (const n of outwardTriangle(nodes, elements, ef)) skin.push(n)
    const [first = -1] = m.bodies.toSorted((a, b) => a - b)
    const list: (readonly [number, number])[] = []
    for (const n of [...m.nodes].toSorted((a, b) => a - b)) {
      const perBody = copyOf.get(n)
      const a = perBody?.get(first)
      const other = [...(perBody?.entries() ?? [])].find(([b, node]) => b !== first && node !== a)
      if (a !== undefined && other !== undefined) list.push([a, other[1]])
    }
    pairs[m.face] = list
  }

  return {
    mesh: {
      ...mesh,
      nodes,
      elements,
      faceNodeSets,
      surfaceTriangles: Uint32Array.from(skin),
    },
    pairs,
  }
}

/** An element face as a skin triangle (corners, then midsides ab bc ca), wound outward. */
const outwardTriangle = (
  nodes: Float64Array,
  elements: Uint32Array,
  [e, f]: ElementFace,
): number[] => {
  const [a = 0, b = 0, c = 0, ab = 0, bc = 0, ca = 0] = faceNodes(elements, [e, f])
  const at = (n: number) => [nodes[3 * n] ?? 0, nodes[3 * n + 1] ?? 0, nodes[3 * n + 2] ?? 0]
  const [pa, pb, pc] = [at(a), at(b), at(c)]
  const u = [0, 1, 2].map((k) => (pb[k] ?? 0) - (pa[k] ?? 0))
  const v = [0, 1, 2].map((k) => (pc[k] ?? 0) - (pa[k] ?? 0))
  const normal = [
    (u[1] ?? 0) * (v[2] ?? 0) - (u[2] ?? 0) * (v[1] ?? 0),
    (u[2] ?? 0) * (v[0] ?? 0) - (u[0] ?? 0) * (v[2] ?? 0),
    (u[0] ?? 0) * (v[1] ?? 0) - (u[1] ?? 0) * (v[0] ?? 0),
  ]
  // The corner of the element not on this face lies inside: the outward normal points away from it.
  const corners = [0, 1, 2, 3].map((k) => elements[10 * e + k] ?? 0)
  const inner = corners.find((n) => n !== a && n !== b && n !== c) ?? a
  const pi = at(inner)
  const toInner = [0, 1, 2].map((k) => (pi[k] ?? 0) - (pa[k] ?? 0))
  const inward = normal.reduce((s, x, k) => s + x * (toInner[k] ?? 0), 0) > 0
  return inward ? [a, c, b, ca, bc, ab] : [a, b, c, ab, bc, ca]
}
