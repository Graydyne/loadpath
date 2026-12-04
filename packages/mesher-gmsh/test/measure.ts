import type { FaceId, VolumeMesh } from "../src/index.ts"

// CalculiX local faces as corner slots (F1 = 1-2-3, F2 = 1-4-2, F3 = 2-4-3, F4 = 3-4-1).
const LOCAL_FACE_CORNERS = [
  [0, 1, 2],
  [0, 3, 1],
  [1, 3, 2],
  [2, 3, 0],
] as const

/** Median corner-to-corner edge length (mm) of the element faces on these geometry faces. */
export const medianEdgeOn = (m: VolumeMesh, faces: readonly FaceId[]): number => {
  const point = (i: number) => [
    m.nodes[3 * i] ?? NaN,
    m.nodes[3 * i + 1] ?? NaN,
    m.nodes[3 * i + 2] ?? NaN,
  ]
  const lengths = faces
    .flatMap((face) => m.faceElementFaces[face] ?? [])
    .flatMap(([element, local]) => {
      const corners = (LOCAL_FACE_CORNERS[local - 1] ?? []).map(
        (slot) => m.elements[10 * element + slot] ?? 0,
      )
      return corners.map((a, k) => {
        const p = point(a)
        const q = point(corners[(k + 1) % 3] ?? 0)
        return Math.hypot(
          (p[0] ?? 0) - (q[0] ?? 0),
          (p[1] ?? 0) - (q[1] ?? 0),
          (p[2] ?? 0) - (q[2] ?? 0),
        )
      })
    })
  const sorted = lengths.toSorted((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? NaN
}

/**
 * The share of elements with a corner on `one` face and another on `other`: elements that reach
 * across the wall between them. With one element through a wall it is most of them; with two or
 * more, only the odd sliver.
 */
export const spanningShare = (
  m: VolumeMesh,
  one: readonly FaceId[],
  other: readonly FaceId[],
): number => {
  const nodesOn = (faces: readonly FaceId[]) =>
    new Set(
      faces
        .flatMap((face) => m.faceElementFaces[face] ?? [])
        .flatMap(([element, local]) =>
          (LOCAL_FACE_CORNERS[local - 1] ?? []).map((slot) => m.elements[10 * element + slot]),
        ),
    )
  const a = nodesOn(one)
  const b = nodesOn(other)
  const elements = m.elements.length / 10
  let spanning = 0
  for (let e = 0; e < elements; e++) {
    const corners = [0, 1, 2, 3].map((slot) => m.elements[10 * e + slot])
    if (corners.some((n) => a.has(n)) && corners.some((n) => b.has(n))) spanning++
  }
  return spanning / elements
}
