import { type EdgeInfo, type FaceId, FaceIdSchema, type Vec3 } from "@loadpath/contracts"
import type { VolumeMesh } from "@loadpath/mesher-gmsh"
import {
  type LoadedGeometry,
  type PlaceName,
  cornerName,
  edgeName,
  faceNameNear,
  insideThePart,
} from "@loadpath/study"

/*
 * Which faces and edge a point of the mesh touches; @loadpath/study turns them into words
 * ("the inside corner between the base and the wall"). Verdicts and singularity reports use
 * these so people and agents can find the place without coordinates or face ids.
 */

export const nodeAt = (mesh: VolumeMesh, i: number): Vec3 => [
  mesh.nodes[3 * i] ?? 0,
  mesh.nodes[3 * i + 1] ?? 0,
  mesh.nodes[3 * i + 2] ?? 0,
]

const dist2 = (mesh: VolumeMesh, i: number, p: Vec3): number => {
  const dx = (mesh.nodes[3 * i] ?? 0) - p[0]
  const dy = (mesh.nodes[3 * i + 1] ?? 0) - p[1]
  const dz = (mesh.nodes[3 * i + 2] ?? 0) - p[2]
  return dx * dx + dy * dy + dz * dz
}

/** The mesh node closest to `p`. */
export const nearestNode = (mesh: VolumeMesh, p: Vec3): number => {
  let best = 0
  let bestD = Infinity
  for (let i = 0; i < mesh.nodes.length / 3; i++) {
    const d = dist2(mesh, i, p)
    if (d < bestD) {
      bestD = d
      best = i
    }
  }
  return best
}

/** The mesh bodies (indices into `mesh.bodies.ids`) whose elements touch `node`. */
export const bodiesAtNode = ({ elements, bodies }: VolumeMesh, node: number): number[] => {
  const found = new Set<number>()
  for (let e = 0; e < elements.length / 10; e++)
    for (let j = 0; j < 10; j++)
      if (elements[10 * e + j] === node) found.add(bodies.elementBody[e] ?? 0)
  return [...found].toSorted((a, b) => a - b)
}

/** Smallest distance from `p` to any of `nodes`. */
export const distanceToNodes = (mesh: VolumeMesh, nodes: Iterable<number>, p: Vec3): number => {
  let best = Infinity
  for (const i of nodes) best = Math.min(best, dist2(mesh, i, p))
  return Math.sqrt(best)
}

/** Faces with a mesh node within `radius` of `p`, closest first. */
export const facesNear = (
  mesh: VolumeMesh,
  p: Vec3,
  radius: number,
): readonly { readonly face: FaceId; readonly distance: number }[] => {
  const out: { face: FaceId; distance: number }[] = []
  for (const [face, nodes] of Object.entries(mesh.faceNodeSets)) {
    const d = distanceToNodes(mesh, nodes, p)
    if (d <= radius) out.push({ face: FaceIdSchema.make(face), distance: d })
  }
  return out.toSorted((a, b) => a.distance - b.distance)
}

/** Nodes shared by two faces: the mesh nodes on the edge between them. */
export const sharedNodes = (mesh: VolumeMesh, a: FaceId, b: FaceId): number[] => {
  const first = new Set(mesh.faceNodeSets[a] ?? [])
  return (mesh.faceNodeSets[b] ?? []).filter((n) => first.has(n))
}

export interface Region {
  /** Words for the place, from derived features: "the top of the base, next to the left hole". */
  readonly name: PlaceName
  /** Faces touching the point, closest first. */
  readonly faces: readonly FaceId[]
  /** The geometric edge the point sits on, when it is on one. */
  readonly edge: EdgeInfo | null
}

/**
 * Name the place around `p`. `tolerance` is the local element size: faces within it count as
 * touching the point.
 */
export const regionAt = (
  geometry: LoadedGeometry,
  mesh: VolumeMesh,
  p: Vec3,
  tolerance: number,
): Region => {
  const near = facesNear(mesh, p, tolerance)
  const faces = near.map((n) => n.face)
  const [first] = faces
  if (first === undefined) return { name: insideThePart, faces, edge: null }
  // A node on three or more faces sits at a vertex of the part.
  const onFaces = near.filter((n) => n.distance <= tolerance * 1e-3).map((n) => n.face)
  if (onFaces.length >= 3) return { name: cornerName(geometry.places, onFaces), faces, edge: null }
  // Look for a geometric edge between two touching faces, preferring sharp inside corners.
  const edges = geometry.index.edges.filter(
    (e) => e.faces.length === 2 && e.faces.every((f) => faces.includes(f)),
  )
  const edge =
    edges.find((e) => e.sharpConcave) ??
    edges.find((e) => e.faces.includes(first)) ??
    edges[0] ??
    null
  return edge === null
    ? { name: faceNameNear(geometry.places, first, p, tolerance), faces, edge: null }
    : { name: edgeName(geometry.places, edge), faces, edge }
}
