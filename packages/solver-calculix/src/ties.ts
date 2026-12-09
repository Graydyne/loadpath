import { num } from "./cards.ts"
import { faceArea, faceNodes, nodeAt } from "./faces.ts"
import { add, dot, norm, scale, sub } from "./math.ts"
import type { DeckPart } from "./parts/types.ts"
import type { ElementFace, SolverMesh, Tie, TieMiss, Vec3 } from "./types.ts"

/*
 * Bonded across a gap or between meshes that do not match: a CalculiX *TIE per pair
 * (docs/specs/assemblies/03-bonded-ties.md, CalculiX manual *TIE). The caller gives the two
 * sides and the measured gap; the rules (which side is the slave, the position tolerance, whether
 * ccx may move nodes) are here, with the deck cards they decide.
 */

/** Tolerance margin over the gap, as a share of the slave side's element size. */
const TOLERANCE_MARGIN = 0.25
/** Above this share of the element size the gap is real: ccx must not move slave nodes across it. */
const ADJUST_LIMIT = 0.01

export interface CompiledTie {
  readonly part: DeckPart
  /** Which of the tie's sides is the slave (dependent) side. */
  readonly slave: 0 | 1
  /** Each slave node with its share of the slave area (mm²), for the unconnected share. */
  readonly slaveArea: ReadonlyMap<number, number>
  /** Every node of both sides: the tie joins their bodies for the rigid-body check. */
  readonly joins: readonly number[]
}

const nodesOf = (mesh: SolverMesh, faces: readonly ElementFace[]): Set<number> =>
  new Set(faces.flatMap((f) => faceNodes(mesh, f)))

/** Mean corner-to-corner edge length of the faces, mm. */
const elementSize = (mesh: SolverMesh, faces: readonly ElementFace[]): number => {
  let sum = 0
  for (const f of faces) {
    const [a = 0, b = 0, c = 0] = faceNodes(mesh, f)
    const [pa, pb, pc] = [nodeAt(mesh, a), nodeAt(mesh, b), nodeAt(mesh, c)]
    sum += norm(sub(pa, pb)) + norm(sub(pb, pc)) + norm(sub(pc, pa))
  }
  return sum / (3 * Math.max(faces.length, 1))
}

/** Faces whose areas differ by less than this share are the same size. */
const SAME_AREA = 0.01

/** What else acts on the mesh's nodes, which decides a tie's slave side. */
export interface NodeUse {
  /** Nodes a single-direction support holds (`*BOUNDARY`). */
  readonly held: ReadonlySet<number>
  /** Nodes a load acts on. */
  readonly loaded: ReadonlySet<number>
  /** Nodes an equation already makes dependent: no slave face may hold one. */
  readonly dependent: ReadonlySet<number>
}

/**
 * The slave side. First the smaller face, which the larger one can cover (a strap on a plate, a
 * gusset's end on a flange: the larger as slave would leave most of it unconnected). Between faces
 * of one size: not a side a load or an equation acts on (a slave node cannot depend on another
 * constraint, CalculiX manual *TIE); then the side a support holds, since ccx leaves its held
 * nodes out of the tie and their reactions stay free of tie forces; then the finer mesh.
 */
const slaveSide = (mesh: SolverMesh, sides: Tie["sides"], use: NodeUse): 0 | 1 => {
  const nodes = sides.map((s) => [...nodesOf(mesh, s)])
  const any = (set: ReadonlySet<number>) => nodes.map((ns) => ns.some((n) => set.has(n)))
  const [a0, a1] = [faceArea(mesh, sides[0]), faceArea(mesh, sides[1])]
  if (Math.abs(a0 - a1) > SAME_AREA * Math.max(a0, a1)) return a1 < a0 ? 1 : 0
  const busy = any(new Set([...use.loaded, ...use.dependent]))
  if (busy[0] !== busy[1]) return busy[0] === true ? 1 : 0
  const held = any(use.held)
  if (held[0] !== held[1]) return held[0] === true ? 0 : 1
  return elementSize(mesh, sides[1]) < elementSize(mesh, sides[0]) ? 1 : 0
}

/** The tie's deck part and what reading its result needs. */
export const compileTie = (
  tie: Tie,
  index: number,
  mesh: SolverMesh,
  use: NodeUse,
): CompiledTie => {
  const slave = slaveSide(mesh, tie.sides, use)
  const master = tie.sides[slave === 0 ? 1 : 0]
  const all = tie.sides[slave]
  const free = all.filter((f) => !faceNodes(mesh, f).some((n) => use.dependent.has(n)))
  const slaveFaces = free.length > 0 ? free : all
  const h = elementSize(mesh, slaveFaces)
  const tolerance = tie.gap + TOLERANCE_MARGIN * h
  const adjust = tie.gap <= ADJUST_LIMIT * h
  const name = `T${index + 1}`
  const slaveArea = new Map<number, number>()
  for (const f of slaveFaces) {
    const share = faceArea(mesh, [f]) / 6
    for (const n of faceNodes(mesh, f)) slaveArea.set(n, (slaveArea.get(n) ?? 0) + share)
  }
  const surface = (out: string[], suffix: string, faces: readonly ElementFace[]) => {
    out.push(`*SURFACE, NAME=${name}${suffix}, TYPE=ELEMENT`)
    for (const [e, f] of faces) out.push(`${e + 1}, S${f}`)
  }
  return {
    part: {
      id: `tie-${index + 1}`,
      model: (out) => {
        surface(out, "S", slaveFaces)
        surface(out, "M", master)
        out.push(
          `*TIE, NAME=${name}, POSITION TOLERANCE=${num(tolerance)}${adjust ? "" : ", ADJUST=NO"}`,
          `${name}S, ${name}M`,
        )
      },
    },
    slave,
    slaveArea,
    joins: [...nodesOf(mesh, tie.sides[0]), ...nodesOf(mesh, tie.sides[1])],
  }
}

/**
 * The part of a held tie node's force that its support takes: `force` on the span of its
 * constraint rows. ccx's RF there also holds the tie's force along the directions the support
 * leaves free (a sliding support's slave node is tied in its other two), which is no reaction.
 */
export const heldPart = (rows: readonly Vec3[], force: Vec3): Vec3 => {
  const basis: Vec3[] = []
  for (const row of rows) {
    let v = row
    for (const e of basis) v = sub(v, scale(e, dot(v, e)))
    if (norm(v) > 1e-9) basis.push(scale(v, 1 / norm(v)))
  }
  return basis.reduce<Vec3>((p, e) => add(p, scale(e, dot(force, e))), [0, 0, 0])
}

/** Each tie's slave nodes ccx left unconnected (`untied`, from its log), and their share of its area. */
export const tieMisses = (
  ties: readonly CompiledTie[],
  untied: readonly number[],
): readonly TieMiss[] =>
  ties.map((tie) => {
    const nodes = untied.filter((n) => tie.slaveArea.has(n))
    const total = [...tie.slaveArea.values()].reduce((s, a) => s + a, 0)
    const missed = nodes.reduce((s, n) => s + (tie.slaveArea.get(n) ?? 0), 0)
    return { slave: tie.slave, nodes, share: total > 0 ? missed / total : 0 }
  })
