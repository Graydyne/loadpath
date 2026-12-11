import { Brand } from "effect"
import { num } from "./cards.ts"
import {
  components,
  type CompiledConstraints,
  freeRigidMotions,
  type PartialCoupling,
} from "./constraints.ts"
import type { Allocator } from "./connectors/nodes.ts"
import { faceArea, faceNodes, nodeAt } from "./faces.ts"
import { norm, sub } from "./math.ts"
import type { DeckPart } from "./parts/types.ts"
import type { ContactFiles } from "./runner.ts"
import type {
  ContactOutput,
  ContactPair,
  ContactPairResult,
  ElementFace,
  SolverMaterials,
  SolverMesh,
  Vec3,
} from "./types.ts"

/*
 * Face-to-face penalty contact (docs/specs/assemblies/05-contact.md §6): one `*SURFACE
 * INTERACTION` per pair so each pair's slope and friction are its own, `TYPE=SURFACE TO SURFACE`
 * always (manual §7.22 forbids mixing formulations; §6.7.6 advises against node-to-face on
 * C3D10; the `mortar-c3d10` spike rejected mortar), `PRESSURE-OVERCLOSURE=LINEAR` never `HARD`
 * (ccx reduces HARD to LINEAR with a warning, spike `hard-is-linear`). Nothing here is a setting:
 * the slave, the slope and the stick slope are derived per pair and reported.
 */

/**
 * The penalty factor c in K = c · E_soft / h (spec 05 §6): the overlap is then p·h / (c·E), a
 * fraction p / (c·E) of an element, 1e-4 of an element at p = E / 1000.
 */
const PENALTY_FACTOR = 10
/** Stick slope λ = K / 100 (manual §6.7.6: "about 100 times smaller than the spring constant"). */
const STICK_RATIO = 100
/** Grounded springs holding a body that only contact holds: k = 1e-6 · E · L (spec 05 §6). */
const STABILISE_FACTOR = 1e-6

/** A penalty slope, MPa/mm; only `penaltySlope` makes one, so no deck carries a hand-set slope. */
export type PenaltySlope = number & Brand.Brand<"PenaltySlope">
const asSlope = Brand.nominal<PenaltySlope>()

/** K = c · E / h, scaled by `scale` (10 for the stiffened re-solve). */
export const penaltySlope = (E: number, h: number, scale = 1): PenaltySlope =>
  asSlope((scale * PENALTY_FACTOR * E) / h)

/** One face's mean corner-to-corner edge length, mm. */
const faceSize = (mesh: SolverMesh, face: ElementFace): number => {
  const [a = 0, b = 0, c = 0] = faceNodes(mesh, face)
  const [pa, pb, pc] = [nodeAt(mesh, a), nodeAt(mesh, b), nodeAt(mesh, c)]
  return (norm(sub(pa, pb)) + norm(sub(pb, pc)) + norm(sub(pc, pa))) / 3
}

/** Each node of the faces with the mean size of the faces it is on, mm: its local element size. */
const nodeSizes = (mesh: SolverMesh, faces: readonly ElementFace[]): Map<number, number> => {
  const sum = new Map<number, { total: number; count: number }>()
  for (const f of faces) {
    const h = faceSize(mesh, f)
    for (const n of faceNodes(mesh, f)) {
      const was = sum.get(n) ?? { total: 0, count: 0 }
      sum.set(n, { total: was.total + h, count: was.count + 1 })
    }
  }
  return new Map([...sum].map(([n, { total, count }]) => [n, total / count]))
}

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

/** The modulus of each element's material. */
const modulusOf = (materials: SolverMaterials): ((e: number) => number) => {
  if ("all" in materials) {
    const { E } = materials.all
    return () => E
  }
  const moduli = materials.table.map((m) => m.E)
  return (e) => moduli[materials.ofElement[e] ?? 0] ?? Number.NaN
}

const nodesOf = (mesh: SolverMesh, faces: readonly ElementFace[]): Set<number> =>
  new Set(faces.flatMap((f) => faceNodes(mesh, f)))

/** Faces whose element sizes differ by less than this share are equally fine. */
const SAME_SIZE = 0.05

/**
 * The slave side (manual §6.7.6: the slave mesh "at least as fine as on the master side,
 * preferably finer"): the finer side; between equally fine sides, the one no support holds; then
 * the smaller, which the larger can cover.
 */
const slaveSide = (
  mesh: SolverMesh,
  sides: ContactPair["sides"],
  held: ReadonlySet<number>,
): 0 | 1 => {
  const [h0, h1] = [elementSize(mesh, sides[0]), elementSize(mesh, sides[1])]
  if (Math.abs(h0 - h1) > SAME_SIZE * Math.max(h0, h1)) return h1 < h0 ? 1 : 0
  const isHeld = sides.map((s) => [...nodesOf(mesh, s)].some((n) => held.has(n)))
  if (isHeld[0] !== isHeld[1]) return isHeld[0] === true ? 1 : 0
  return faceArea(mesh, sides[1]) < faceArea(mesh, sides[0]) ? 1 : 0
}

/** A pair as written: its sides, slave, slope and the cards that write it. */
export interface CompiledContact {
  readonly part: DeckPart
  readonly slave: 0 | 1
  readonly slaveName: string
  readonly masterName: string
  readonly slope: PenaltySlope
  /** The slave's mean element size, mm: the overlap is judged against it. */
  /**
   * The slave's finest element size, mm, which the slope comes from: the overlap is then at most
   * p / (10 E) of the local element anywhere on the pair, refined contact zone included.
   */
  readonly elementSize: number
  /** Each slave node's local element size, mm: its overlap is judged against it. */
  readonly nodeSize: ReadonlyMap<number, number>
  /** The slave's nodes, sorted. */
  readonly slaveNodes: readonly number[]
  /** Every node of both sides. */
  readonly nodes: readonly number[]
}

/** An element-face `*SURFACE` (ids are index + 1). */
const surface = (out: string[], surfaceName: string, faces: readonly ElementFace[]) => {
  out.push(`*SURFACE, NAME=${surfaceName}, TYPE=ELEMENT`)
  for (const [e, f] of faces) out.push(`${e + 1}, S${f}`)
}

/** The pair's deck part: two element surfaces, its interaction and the contact pair card. */
export const compileContact = (
  pair: ContactPair,
  index: number,
  mesh: SolverMesh,
  materials: SolverMaterials,
  held: ReadonlySet<number>,
  scale: number,
): CompiledContact => {
  const slave = slaveSide(mesh, pair.sides, held)
  const slaveFaces = pair.sides[slave]
  const masterFaces = pair.sides[slave === 0 ? 1 : 0]
  const sizes = nodeSizes(mesh, slaveFaces)
  const h = Math.min(...slaveFaces.map((f) => faceSize(mesh, f)))
  const E = modulusOf(materials)
  const softest = Math.min(...pair.sides.flat().map(([e]) => E(e)))
  const slope = penaltySlope(softest, h, scale)
  const name = `C${index + 1}`
  const [slaveName, masterName] = [`${name}S`, `${name}M`]
  return {
    part: {
      id: `contact-${index + 1}`,
      model: (out) => {
        surface(out, slaveName, slaveFaces)
        surface(out, masterName, masterFaces)
        out.push(
          `*SURFACE INTERACTION, NAME=SI${index + 1}`,
          "*SURFACE BEHAVIOR, PRESSURE-OVERCLOSURE=LINEAR",
          num(slope),
        )
        if (pair.friction !== null)
          out.push("*FRICTION", `${num(pair.friction)}, ${num(slope / STICK_RATIO)}`)
        out.push(
          `*CONTACT PAIR, INTERACTION=SI${index + 1}, TYPE=SURFACE TO SURFACE`,
          `${slaveName}, ${masterName}`,
        )
      },
      output: (out) => {
        out.push(`*CONTACT PRINT, SLAVE=${slaveName}, MASTER=${masterName}, FREQUENCY=1000`, "CF")
      },
      // A two-step deck reads the pair at the first step's end too (a clamp force when tightened).
      firstOutput: (out) => {
        out.push(`*CONTACT PRINT, SLAVE=${slaveName}, MASTER=${masterName}, FREQUENCY=1000`, "CF")
      },
    },
    slave,
    slaveName,
    masterName,
    slope,
    elementSize: h,
    nodeSize: sizes,
    slaveNodes: [...nodesOf(mesh, slaveFaces)].toSorted((a, b) => a - b),
    nodes: [...nodesOf(mesh, pair.sides[0]), ...nodesOf(mesh, pair.sides[1])],
  }
}

/** Grounded springs on one body only contact holds. */
export interface Stabiliser {
  /** Its connected component, as `freeRigidMotions` numbers bodies. */
  readonly component: number
  /** Every node of the body. */
  readonly body: readonly number[]
  /** The spring nodes (three, not on one line) and the stiffness of each spring, N/mm. */
  readonly nodes: readonly number[]
  readonly stiffness: number
}

/** Three nodes of `nodes` far apart and not on one line: the first, the farthest, then the most off it. */
const threeApart = (mesh: SolverMesh, nodes: readonly number[]): number[] => {
  const [first] = nodes
  if (first === undefined) return []
  const p0 = nodeAt(mesh, first)
  const far = nodes.reduce((b, n) =>
    norm(sub(nodeAt(mesh, n), p0)) > norm(sub(nodeAt(mesh, b), p0)) ? n : b,
  )
  const axis = sub(nodeAt(mesh, far), p0)
  const off = (n: number): number => {
    const d = sub(nodeAt(mesh, n), p0)
    const t = (d[0] * axis[0] + d[1] * axis[1] + d[2] * axis[2]) / Math.max(1e-30, norm(axis) ** 2)
    return norm(sub(d, [t * axis[0], t * axis[1], t * axis[2]]))
  }
  const third = nodes.reduce((b, n) => (off(n) > off(b) ? n : b))
  return [first, far, third]
}

/**
 * The bodies the supports and bonds leave free whose only hold is a contact pair: each gets three
 * grounded springs in x, y and z (spec 05 §6). The run then shows whether contact holds them: the
 * springs' force is measured afterwards and a run whose springs carry the load is refused.
 */
export const stabilisers = (
  mesh: SolverMesh,
  materials: SolverMaterials,
  constraints: CompiledConstraints,
  joins: readonly (readonly number[])[],
  /** Connectors' partial couplings: what they hold counts, as in the rigid-body check. */
  couplings: readonly PartialCoupling[],
  contacts: readonly CompiledContact[],
): readonly Stabiliser[] => {
  if (contacts.length === 0) return []
  const free = new Set(freeRigidMotions(mesh, constraints, joins, couplings).map((m) => m.body))
  if (free.size === 0) return []
  const { of, count } = components(mesh, joins)
  const touching = new Set(contacts.flatMap((c) => c.nodes.map((n) => of[n] ?? -1)))
  const E = modulusOf(materials)
  const elementOf = new Int32Array(count).fill(-1)
  for (let e = 0; e < mesh.elements.length / 10; e++) {
    const b = of[mesh.elements[10 * e] ?? 0] ?? -1
    if (b >= 0 && elementOf[b] === -1) elementOf[b] = e
  }
  const out: Stabiliser[] = []
  for (const b of [...free].toSorted((x, y) => x - y)) {
    if (!touching.has(b)) continue
    const body: number[] = []
    for (let n = 0; n < of.length; n++) if (of[n] === b) body.push(n)
    let lo: Vec3 = [Infinity, Infinity, Infinity]
    let hi: Vec3 = [-Infinity, -Infinity, -Infinity]
    for (const n of body) {
      const x = nodeAt(mesh, n)
      lo = [Math.min(lo[0], x[0]), Math.min(lo[1], x[1]), Math.min(lo[2], x[2])]
      hi = [Math.max(hi[0], x[0]), Math.max(hi[1], x[1]), Math.max(hi[2], x[2])]
    }
    const L = norm(sub(hi, lo))
    out.push({
      component: b,
      body,
      nodes: threeApart(mesh, body),
      stiffness: STABILISE_FACTOR * E(elementOf[b] ?? 0) * L,
    })
  }
  return out
}

/** Element numbers for the springs start past the solid elements. */
export const stabiliserPart = (stabilised: readonly Stabiliser[], extra: Allocator): DeckPart => {
  // Element ids are taken now, once, so every write of the deck numbers them the same.
  const springs = stabilised.map((s) =>
    [1, 2, 3].map((dof) => ({
      dof,
      ids: s.nodes.map((n) => [extra.element() + 1, n + 1] as const),
    })),
  )
  return {
    id: "stabilise",
    model: (out) => {
      springs.forEach((dofs, b) => {
        for (const { dof, ids } of dofs) {
          out.push(`*ELEMENT, TYPE=SPRING1, ELSET=STAB${b + 1}D${dof}`)
          for (const [id, node] of ids) out.push(`${id}, ${node}`)
          out.push(
            `*SPRING, ELSET=STAB${b + 1}D${dof}`,
            String(dof),
            num(stabilised[b]?.stiffness ?? 0),
          )
        }
      })
    },
  }
}

/** The pairs, springs and steps of a finished contact solve, from its readings. */
export const contactOutput = (
  contacts: readonly CompiledContact[],
  stabilised: readonly Stabiliser[],
  files: ContactFiles,
  displacement: Float64Array,
): ContactOutput => ({
  pairs: pairResults(contacts, files),
  steps: files.steps,
  lastCounts: files.lastCounts,
  stabilised: stabilised.map((s) => ({ nodes: s.body, springForce: springForce(s, displacement) })),
})

/** Each pair's force and slave nodes, from one step's CF statistics and CONTACT block. */
export const pairResults = (
  contacts: readonly CompiledContact[],
  files: Pick<ContactFiles, "forces" | "frd">,
): ContactPairResult[] =>
  contacts.map((c): ContactPairResult => {
    // parseContactForces checked every pair is there.
    const f = files.forces.get(`${c.slaveName}/${c.masterName}`)
    if (f === undefined) throw new Error(`contact pair ${c.slaveName} was not read`)
    const v = files.frd.values
    return {
      slave: c.slave,
      force: f.force,
      at: f.at,
      moment: f.moment,
      normalForce: -f.normal,
      shearForce: f.shear,
      area: f.area,
      slope: c.slope,
      elementSize: c.elementSize,
      nodes: c.slaveNodes.map((node) => ({
        node,
        size: c.nodeSize.get(node) ?? c.elementSize,
        opening: v[6 * node] ?? NaN,
        slip: Math.hypot(v[6 * node + 1] ?? NaN, v[6 * node + 2] ?? NaN),
        pressure: v[6 * node + 3] ?? NaN,
        shear: Math.hypot(v[6 * node + 4] ?? NaN, v[6 * node + 5] ?? NaN),
      })),
    }
  })

/** Total force the springs carry at displacement `u` (3 per node), N. */
const springForce = (s: Stabiliser, u: Float64Array): number =>
  s.nodes.reduce(
    (sum, n) =>
      sum +
      s.stiffness *
        (Math.abs(u[3 * n] ?? NaN) + Math.abs(u[3 * n + 1] ?? NaN) + Math.abs(u[3 * n + 2] ?? NaN)),
    0,
  )
