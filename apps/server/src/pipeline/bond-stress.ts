import {
  type FaceId,
  type ResultSummary,
  type Vec3,
  formatFactor,
  formatNumber,
} from "@loadpath/contracts"
import type { VolumeMesh } from "@loadpath/mesher-gmsh"
import type { TiedPair } from "@loadpath/study"

/*
 * Whether the stress beside a bond can be trusted (assemblies spec 03, "Stress beside a bond").
 * CalculiX's *TIE holds each node of one face to the face opposite. Where the two meshes do not
 * line up that disturbs the stress next to the joint, high in one place and low in the next, and a
 * finer mesh does not settle it. A low reading is never the peak, so the check cannot wait for the
 * peak to be there: it asks what the verdict would be if the stress there were twice what it reads.
 */

type Check = ResultSummary["quality"]["checks"][number]
type Points = Pick<VolumeMesh, "nodes">

/** How far the disturbance reaches, in element sizes of the bonded faces: 2.4 at most, measured. */
const REACH_SIZES = 3
/** The lowest stress measured beside such a bond was 0.52 of the true one. */
const TRUE_OVER_READ = 2
/** Nodes line up when their offset along the face is under this share of the element size. */
const LINED_UP = 0.01

export type BondStress =
  | { readonly kind: "linedUp" }
  /** Even at twice its reading, the stress there would not change the verdict. */
  | { readonly kind: "approximate" }
  /** The part's weakest place is beside the bond. */
  | { readonly kind: "governs" }
  /** At twice its reading, the stress there would govern, with this demand. */
  | { readonly kind: "couldHide"; readonly demand: number }

const at = (mesh: Points, n: number): Vec3 => [
  mesh.nodes[3 * n] ?? 0,
  mesh.nodes[3 * n + 1] ?? 0,
  mesh.nodes[3 * n + 2] ?? 0,
]

/** The distance from a point to the nearest of `nodes`, exact up to `reach`, Infinity beyond it. */
const nearestWithin = (mesh: Points, nodes: Iterable<number>, reach: number) => {
  const cells = new Map<string, Vec3[]>()
  const cell = (v: number) => Math.floor(v / reach)
  for (const n of nodes) {
    const p = at(mesh, n)
    const key = p.map(cell).join()
    const held = cells.get(key)
    if (held === undefined) cells.set(key, [p])
    else held.push(p)
  }
  return (p: Vec3): number => {
    const [i, j, k] = [cell(p[0]), cell(p[1]), cell(p[2])]
    let best = Infinity
    for (let a = i - 1; a <= i + 1; a++)
      for (let b = j - 1; b <= j + 1; b++)
        for (let c = k - 1; c <= k + 1; c++)
          for (const q of cells.get(`${a},${b},${c}`) ?? [])
            best = Math.min(best, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]))
    return best <= reach ? best : Infinity
  }
}

interface BondInput {
  readonly mesh: Points
  /** The nodes of the two bonded faces. */
  readonly sides: readonly [readonly number[], readonly number[]]
  /** How far apart the CAD faces are, mm. */
  readonly gap: number
  /** The faces' element size, mm. */
  readonly size: number
  readonly trusted: Uint8Array
  /** What the verdict ranks each node by, higher nearer to failing: 1 / safety factor, or stress. */
  readonly demand: Float64Array
  /** The node the verdict is read at. */
  readonly weakest: number
}

export const bondStress = ({
  mesh,
  sides,
  gap,
  size,
  trusted,
  demand,
  weakest,
}: BondInput): BondStress => {
  const across = nearestWithin(mesh, sides[1], gap + size)
  const back = nearestWithin(mesh, sides[0], gap + size)
  const offsets = [
    ...sides[0].map((n) => across(at(mesh, n))),
    ...sides[1].map((n) => back(at(mesh, n))),
  ]
  // The gap itself is no offset: only what is left of the distance along the face.
  const offset = (d: number) => Math.sqrt(Math.max(0, d * d - gap * gap))
  // A node with none near it lies where the other face does not reach.
  const joined = offsets.filter((d) => offset(d) <= size)
  if (joined.every((d) => offset(d) <= LINED_UP * size)) return { kind: "linedUp" }
  const reach = REACH_SIZES * size
  const bond = [
    ...sides[0].filter((n) => offset(across(at(mesh, n))) <= size),
    ...sides[1].filter((n) => offset(back(at(mesh, n))) <= size),
  ]
  const toBond = nearestWithin(mesh, bond, reach)
  const beside = (n: number) => toBond(at(mesh, n)) <= reach
  if (beside(weakest)) return { kind: "governs" }
  let highest = 0
  for (let n = 0; n < demand.length; n++)
    if (trusted[n] === 1 && (demand[n] ?? 0) > highest && beside(n)) highest = demand[n] ?? 0
  const could = TRUE_OVER_READ * highest
  return could > (demand[weakest] ?? 0)
    ? { kind: "couldHide", demand: could }
    : { kind: "approximate" }
}

/** The mean edge length of the elements' faces on `nodes`, mm: a bonded face's element size. */
export const sizeOn = (mesh: VolumeMesh, nodes: readonly number[]): number => {
  const on = new Set(nodes)
  let sum = 0
  let edges = 0
  for (let e = 0; e < mesh.elements.length / 10; e++) {
    const corners = [0, 1, 2, 3].flatMap((k) => {
      const n = mesh.elements[10 * e + k] ?? -1
      return on.has(n) ? [at(mesh, n)] : []
    })
    if (corners.length !== 3) continue
    corners.forEach((p, i) => {
      const q = corners[(i + 1) % 3] ?? p
      sum += Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2])
      edges += 1
    })
  }
  return edges === 0 ? 0 : sum / edges
}

/** What each bond of a solved run could hide. */
export const bondStresses = (
  mesh: VolumeMesh,
  ties: readonly TiedPair[],
  read: Pick<BondInput, "trusted" | "demand" | "weakest">,
): readonly { readonly between: TiedPair["between"]; readonly stress: BondStress }[] =>
  ties.map(({ between, faces, gap }) => {
    const nodesOf = (side: readonly FaceId[]) => [
      ...new Set(side.flatMap((f) => mesh.faceNodeSets[f] ?? [])),
    ]
    const sides = [nodesOf(faces[0]), nodesOf(faces[1])] as const
    const size = Math.max(sizeOn(mesh, sides[0]), sizeOn(mesh, sides[1]))
    return { between, stress: bondStress({ mesh, sides, gap, size, ...read }) }
  })

const REMEDY =
  "A finer mesh won't fix this. If the parts really touch in the design, close the gap in the CAD."

/** The number the verdict reads: the lowest safety factor, or the peak stress with no yield. */
export interface ReadNumber {
  readonly quantity: "safetyFactor" | "vonMises"
  readonly value: number
}

const NAME: { readonly [K in ReadNumber["quantity"]]: string } = {
  safetyFactor: "safety factor",
  vonMises: "peak stress",
}
const shown = (quantity: ReadNumber["quantity"], demand: number): string =>
  quantity === "safetyFactor" ? formatFactor(1 / demand) : `${formatNumber(demand)} MPa`

/** The bond check with what the stress beside the bonds could hide. */
export const withBondStress = (
  check: Check,
  bonds: readonly { readonly between: readonly [string, string]; readonly stress: BondStress }[],
  { quantity, value }: ReadNumber,
): Check => {
  const name = NAME[quantity]
  const now = quantity === "safetyFactor" ? formatFactor(value) : `${formatNumber(value)} MPa`
  const doubts = bonds.flatMap(({ between: [a, b], stress }) =>
    stress.kind === "governs"
      ? [
          `The ${name} is read beside the bond between ${a} and ${b}, where the two meshes don't line up. Stress there can read too high or too low.`,
        ]
      : stress.kind === "couldHide"
        ? [
            `Stress beside the bond between ${a} and ${b} can read too low, because the two meshes don't line up. If it reads half its true value, the ${name} is ${shown(quantity, stress.demand)}, not ${now}.`,
          ]
        : [],
  )
  const said = check.status === "pass" && doubts.length > 0 ? [] : [check.message]
  if (doubts.length > 0)
    return { ...check, status: "warn", message: [...said, ...doubts, REMEDY].join(" ") }
  if (!bonds.some((b) => b.stress.kind === "approximate")) return check
  return {
    ...check,
    message: `${check.message} Stress beside the bond is approximate, because the meshes don't line up, but not by enough to change the ${name}.`,
  }
}
