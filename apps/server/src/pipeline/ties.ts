import {
  type ResultSummary,
  type SuggestedFix,
  type Vec3,
  formatDataNumber,
  formatNumber,
  formatPercent,
} from "@loadpath/contracts"
import type { VolumeMesh } from "@loadpath/mesher-gmsh"
import type { TieMiss } from "@loadpath/solver-calculix"
import type { LoadedGeometry, TiedPair } from "@loadpath/study"
import { regionAt } from "./regions.ts"

/*
 * Whether the bonds across gaps held (assemblies spec 03): every slave node a tie left
 * unconnected is counted and placed, and a bond missing more than 1% of its face refuses the run,
 * because the joint is then softer than the model claims.
 */

type Check = ResultSummary["quality"]["checks"][number]

/** Above this share of a tie's slave face unconnected, the run is refused. */
const TIE_FAIL_SHARE = 0.01

const capital = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`

const nodeAt = (mesh: VolumeMesh, i: number): Vec3 => [
  mesh.nodes[3 * i] ?? NaN,
  mesh.nodes[3 * i + 1] ?? NaN,
  mesh.nodes[3 * i + 2] ?? NaN,
]

/** The missed node nearest their centroid: a point of the slave face to name the place by. */
const middleOf = (mesh: VolumeMesh, nodes: readonly number[]): Vec3 => {
  const points = nodes.map((n) => nodeAt(mesh, n))
  const c = points
    .reduce<Vec3>((s, p) => [s[0] + p[0], s[1] + p[1], s[2] + p[2]], [0, 0, 0])
    .map((v) => v / points.length)
  const d = (p: Vec3) => Math.hypot(p[0] - (c[0] ?? 0), p[1] - (c[1] ?? 0), p[2] - (c[2] ?? 0))
  return points.reduce((best, p) => (d(p) < d(best) ? p : best), points[0] ?? [0, 0, 0])
}

interface TieInput {
  readonly geometry: LoadedGeometry
  readonly mesh: VolumeMesh
  readonly ties: readonly TiedPair[]
  readonly misses: readonly TieMiss[]
  readonly globalSize: number
}

/** The `ties` check of a run with ties; null when nothing was tied. */
export const tiesCheck = ({ geometry, mesh, ties, misses, globalSize }: TieInput): Check | null => {
  if (ties.length === 0) return null
  const missed = misses.flatMap((miss, i) => {
    const pair = ties[i]
    if (pair === undefined || miss.nodes.length === 0) return []
    const slave = pair.between[miss.slave]
    const other = pair.between[miss.slave === 0 ? 1 : 0]
    const where = regionAt(geometry, mesh, middleOf(mesh, miss.nodes), globalSize).name
    return [{ miss, pair, slave, other, where }]
  })
  if (missed.length === 0)
    return {
      id: "ties",
      status: "pass",
      message: `Every bonded face is connected: ${ties
        .map((t) => `${t.between[0]} and ${t.between[1]} across ${formatNumber(t.gap, 3)} mm`)
        .join("; ")}.`,
      value: 0,
    }
  const worst = missed.reduce((a, b) => (b.miss.share > a.miss.share ? b : a))
  const share = worst.miss.share
  const said = missed
    .map(
      (m) =>
        `${formatPercent(m.miss.share * 100)} of ${m.slave}'s face bonded to ${m.other}, near ${m.where}`,
    )
    .join("; ")
  const [first, ...rest] = worst.pair.faces[worst.miss.slave]
  const fix: SuggestedFix | undefined =
    first === undefined
      ? undefined
      : {
          cmd: "mesh.refine",
          target: { faces: [first, ...rest] },
          size: `${formatDataNumber(globalSize / 2, 2)} mm`,
        }
  const withFix = fix === undefined ? {} : { fix }
  return share > TIE_FAIL_SHARE
    ? {
        id: "ties",
        status: "fail",
        message: `Part of ${worst.slave}'s bond to ${worst.other} is not connected: ${said}. The joint is softer there than the model says (limit 1%). If the faces line up, mesh that face finer; if part of it has nothing opposite, change the CAD so the faces match, or leave the pair free.`,
        value: share * 100,
        ...withFix,
      }
    : {
        id: "ties",
        status: "warn",
        message: `Trusted with caveats: a little of a bond is not connected: ${said} (limit 1%).`,
        value: share * 100,
        ...withFix,
      }
}

/** One verdict note per tie: "The tip half is bonded to the root half across a 0.1 mm gap." */
export const tieNotes = (ties: readonly TiedPair[]): readonly string[] =>
  ties.map(
    (t) =>
      `${capital(t.between[1])} is bonded to ${t.between[0]} across a ${formatNumber(t.gap, 3)} mm gap.`,
  )
