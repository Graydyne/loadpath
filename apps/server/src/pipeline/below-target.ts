/*
 * How much of the part fails its safety-factor target: the share of the trusted volume whose
 * safety factor is below it. SolidWorks' "areas below factor of safety" shows the same region in
 * red; this says how big it is, for results.summary and the below-target legend.
 */

/** A C3D10 mesh: xyz per node, ten node indices per element, the four corners first. */
export interface TetMesh {
  readonly nodes: ArrayLike<number>
  readonly elements: ArrayLike<number>
}

const NODES = 10

/** The straight-sided volume of element `e`, from its four corners. */
const cornerVolume = (mesh: TetMesh, e: number): number => {
  const corner = (k: number, c: number) =>
    mesh.nodes[3 * (mesh.elements[NODES * e + k] ?? 0) + c] ?? 0
  const d = [1, 2, 3].map((k) => [0, 1, 2].map((c) => corner(k, c) - corner(0, c)))
  const [a = [], b = [], c = []] = d
  const det =
    (a[0] ?? 0) * ((b[1] ?? 0) * (c[2] ?? 0) - (b[2] ?? 0) * (c[1] ?? 0)) -
    (a[1] ?? 0) * ((b[0] ?? 0) * (c[2] ?? 0) - (b[2] ?? 0) * (c[0] ?? 0)) +
    (a[2] ?? 0) * ((b[0] ?? 0) * (c[1] ?? 0) - (b[1] ?? 0) * (c[0] ?? 0))
  return Math.abs(det) / 6
}

/**
 * The share (0 to 1) of the trusted volume whose safety factor is below `limit`. An element
 * counts whole, by the mean safety factor at its four corners, and only when every corner is
 * trusted: an excluded singular region has no real safety factor to count.
 */
export function belowTargetShare(
  mesh: TetMesh,
  safetyFactor: ArrayLike<number>,
  trusted: ArrayLike<number>,
  limit: number,
): number {
  let total = 0
  let below = 0
  const count = mesh.elements.length / NODES
  for (let e = 0; e < count; e++) {
    let sum = 0
    let all = true
    for (let k = 0; k < 4; k++) {
      const n = mesh.elements[NODES * e + k] ?? 0
      if (trusted[n] !== 1) all = false
      sum += safetyFactor[n] ?? 0
    }
    if (!all) continue
    const v = cornerVolume(mesh, e)
    total += v
    if (sum / 4 < limit) below += v
  }
  return total > 0 ? below / total : 0
}
