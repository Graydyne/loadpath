import {
  convert,
  type BodyId,
  type JointResult,
  type JointState,
  type ResultSummary,
  type Vec3,
  cross,
  dot,
  formatNumber,
  formatPercent,
  scale,
  sub,
  vecLength,
} from "@loadpath/contracts"
import type { VolumeMesh } from "@loadpath/mesher-gmsh"
import {
  type Connector,
  type ConnectorForces,
  type ContactPairResult,
  type SolveResult,
  nodalAreas,
} from "@loadpath/solver-calculix"
import { type LoadedGeometry, type Study, connectionsOf } from "@loadpath/study"
import type { ContactInterface } from "../interfaces.ts"
import type { ConnectorSource } from "./connectors.ts"

/*
 * A preloaded bolt's two steps read back (assemblies spec 09 §7): the tension it reached when
 * tightened, whether its tightening stayed locked in the service step, and per interface it clamps the
 * clamp force before and after, the joint constant C, and whether the joint stayed closed. The
 * `preload` check gates the numbers (each bolt within 1% of its preload, its tightening held, the
 * tightening internal to the model); the joint's state is a physical outcome, never a trust
 * failure: a converged joint that separates is a valid result.
 */

type Check = ResultSummary["quality"]["checks"][number]

/** Each bolt reaches its preload within this share at the end of tightening (PRD §8). */
const REACHED = 0.01
/**
 * ccx prints a displacement to 7 significant digits: a held tightening that moved by less than this
 * share of its closing between the steps has not moved.
 */
const LOCKED = 2e-6
/** The supports' total after tightening, against the preloads: an internal load leaks nothing. */
const LEAKED = 1e-3
/** A joint left with less than this share of its clamp force near its bolt has separated. */
const SEPARATED = 0.01
/** Pressed over this much less of its area round the bolt than when tightened: opening. */
const OPENING = 0.1
/** A load that moved the bolt and the clamp by less than this share of the preload gives no C. */
const NO_CHANGE = 1e-3
/** The textbook and the model's C differ by more than this share: said as a note. */
const LOOSE = 0.5

/** The request's bolts' preloads, N, summed: 0 without a preloaded bolt. */
export const preloadTotal = (connectors: readonly Connector[]): number =>
  connectors.reduce((t, c) => t + (c.kind === "bolt" ? (c.preload ?? 0) : 0), 0)

/** The interfaces whose bodies are bonded, by id: faces a preload clamps but cannot open. */
export const bondedInterfaces = (study: Study, geometry: LoadedGeometry): ReadonlySet<string> =>
  new Set(
    connectionsOf(study, geometry).flatMap((c) =>
      c.kind === "bonded" ? [c.interface.id as string] : [],
    ),
  )

/** One preloaded bolt, as the summary reports it. */
interface PreloadRow {
  readonly target: number
  readonly reached: number
}

export interface PreloadOutcome {
  /** The `preload` check; null when the study has no preloaded bolt. */
  readonly check: Check | null
  /** Per connector source, in order: its preload row; null for one without preload. */
  readonly rows: readonly (PreloadRow | null)[]
  readonly joints: readonly JointResult[]
  readonly notes: readonly string[]
  /**
   * For the no-separation criterion: every contact joint closed, one separated (named), or
   * unknown when a preloaded joint is bonded or there is none to judge.
   */
  readonly separation:
    | { readonly state: "closed" }
    | { readonly state: "separated"; readonly where: string }
    | { readonly state: "unknown"; readonly why: string }
}

export interface PreloadInput {
  readonly sources: readonly ConnectorSource[]
  readonly result: Pick<SolveResult, "connectors" | "firstStep" | "contact">
  /** Per solver contact pair, in order: the connection it came from. */
  readonly contacts: readonly ContactInterface[]
  /** Each interface's two bodies, by interface id. */
  readonly interfaceBodies: ReadonlyMap<string, readonly [BodyId, BodyId]>
  /** Interfaces between bodies that are bonded (tied or sharing nodes). */
  readonly bonded: ReadonlySet<string>
  /** The bodies' names in words. */
  readonly bodyName: (body: BodyId) => string
  readonly mesh: VolumeMesh
  /** Young's modulus of a body's material, MPa. */
  readonly modulusOf: (body: BodyId) => number
}

const kN = (n: number) => `${formatNumber(convert("force", n, "N", "kN"), 3)} kN`

/** The bolt's tension from its head end's force: positive when pulled (as connectors.ts reads it). */
const tensionOf = (source: ConnectorSource, forces: ConnectorForces | undefined): number => {
  const c = source.connector
  if (c.kind !== "bolt" || forces === undefined) return Number.NaN
  const a = scale(sub(c.nutAt, c.headAt), 1 / vecLength(sub(c.nutAt, c.headAt)))
  return dot(forces.ends[0]?.force ?? [Number.NaN, Number.NaN, Number.NaN], a)
}

/**
 * The textbook joint constant C = k_b / (k_b + k_m): the shank's stiffness E A_d / grip, the
 * members' as 30° frusta from the head's and the nut's bearing faces meeting at mid-grip, each
 * layer of its own body's modulus (Budynas and Nisbett, Shigley's Mechanical Engineering Design,
 * 10th ed., §8-5, eq. 8-20; Wileman, Choudhury and Green, J. Mech. Des. 113 (1991) 432-437). A
 * cross-check of the model's C, never a check.
 */
const textbookConstant = (source: ConnectorSource, modulusOf: (body: BodyId) => number): number => {
  const { connector: c, stack } = source
  if (c.kind !== "bolt" || stack === null) return Number.NaN
  const d = c.diameter
  const kb = (c.material.E * Math.PI * d * d) / 4 / stack.grip
  const tan30 = Math.tan(Math.PI / 6)
  const frustum = (E: number, t: number, D: number) =>
    (Math.PI * E * d * tan30) /
    Math.log(((2 * t * tan30 + D - d) * (D + d)) / ((2 * t * tan30 + D + d) * (D - d)))
  // From one bearing face to mid-grip, through the layers in that order.
  const side = (layers: typeof stack.layers, washer: number): number => {
    let flexibility = 0
    let depth = 0
    const half = stack.grip / 2
    for (const layer of layers) {
      const t = Math.min(layer.thickness, half - depth)
      if (t <= 0) break
      flexibility += 1 / frustum(modulusOf(layer.body), t, washer + 2 * depth * tan30)
      depth += t
    }
    return flexibility
  }
  const km =
    1 /
    (side(stack.layers, 2 * stack.head.outer) +
      side(stack.layers.toReversed(), 2 * stack.nut.outer))
  return kb / (kb + km)
}

/** One contact pair's share near each bolt: the clamp force and the pressed area round it. */
interface Zone {
  readonly force: number
  readonly pressed: number
}

const zones = (
  pair: ContactPairResult,
  areas: ReadonlyMap<number, number>,
  owner: ReadonlyMap<number, number>,
): ReadonlyMap<number, Zone> => {
  const weight = new Map<number, number>()
  const pressed = new Map<number, number>()
  let all = 0
  for (const n of pair.nodes) {
    const k = owner.get(n.node)
    const a = areas.get(n.node) ?? 0
    if (k === undefined || !(n.pressure > 0)) continue
    const w = n.pressure * a
    all += w
    weight.set(k, (weight.get(k) ?? 0) + w)
    pressed.set(k, (pressed.get(k) ?? 0) + a)
  }
  // The printed total (CF) split by each bolt's share of the pressure there.
  const out = new Map<number, Zone>()
  for (const k of new Set(owner.values()))
    out.set(k, {
      force: all > 0 ? (pair.normalForce * (weight.get(k) ?? 0)) / all : 0,
      pressed: pressed.get(k) ?? 0,
    })
  return out
}

/** The preload check, rows and joints of a solve (see the file's comment). */
export const judgePreload = (input: PreloadInput): PreloadOutcome => {
  const { sources, result } = input
  const preloaded = sources.flatMap((s, i) =>
    s.connector.kind === "bolt" && s.connector.preload !== null
      ? [{ s, i, target: s.connector.preload }]
      : [],
  )
  if (preloaded.length === 0)
    return {
      check: null,
      rows: sources.map(() => null),
      joints: [],
      notes: [],
      separation: { state: "unknown", why: "the study has no preloaded bolt" },
    }
  const first = result.firstStep
  const fail = (message: string): PreloadOutcome => ({
    check: { id: "preload", status: "fail", message },
    rows: sources.map(() => null),
    joints: [],
    notes: [],
    separation: { state: "unknown", why: "the preload could not be read" },
  })
  if (first === null)
    return fail(
      "The tightening step's end could not be read, so the preloads cannot be shown to have been reached.",
    )

  // Reached, and held: each bolt's tension when tightened, and how far it was drawn in, both steps.
  const reached = preloaded.map(({ s, i, target }) => {
    const tension = tensionOf(s, first.connectors[i])
    const before = first.connectors[i]?.pretension ?? Number.NaN
    const after = result.connectors[i]?.pretension ?? Number.NaN
    const moved = Math.abs(after - before)
    return {
      s,
      i,
      target,
      tension,
      off: Math.abs(tension - target) / target,
      locked: Number.isFinite(moved) && moved <= LOCKED * Math.max(Math.abs(before), 1e-9),
      moved,
    }
  })
  const unread = reached.find((r) => !Number.isFinite(r.tension) || !Number.isFinite(r.moved))
  if (unread !== undefined)
    return fail(
      `${unread.s.name}'s force or its tightening was not printed for both steps, so its preload is not shown.`,
    )
  const short = reached.filter((r) => r.off > REACHED)
  const loose = reached.filter((r) => !r.locked)
  const totalPreload = preloaded.reduce((t, p) => t + p.target, 0)
  const leaked = vecLength(
    first.reactions.reduce<Vec3>((t, r) => [t[0] + r[0], t[1] + r[1], t[2] + r[2]], [0, 0, 0]),
  )
  const worst = Math.max(...reached.map((r) => r.off))
  const problems = [
    ...short.map(
      (r) =>
        `${r.s.name} reached only ${kN(r.tension)} of its ${kN(r.target)} preload when tightened (limit 1%)`,
    ),
    ...loose.map(
      (r) =>
        `${r.s.name}'s tightening was not held in the service step: it moved ${formatNumber(r.moved, 3)} mm`,
    ),
    ...(leaked > LEAKED * totalPreload
      ? [
          `tightening left ${kN(leaked)} on the supports, though a preload pushes and pulls only inside the joint (limit 0.1% of the preload)`,
        ]
      : []),
  ]
  const check: Check =
    problems.length > 0
      ? {
          id: "preload",
          status: "fail",
          message: `${capital(problems.join("; "))}. A solver modelling fault, so no numbers are shown.`,
          value: worst * 100,
        }
      : {
          id: "preload",
          status: "pass",
          message: `${reached.length === 1 ? "The bolt" : `All ${reached.length} bolts`} reached ${reached.length === 1 ? "its" : "their"} preload within ${formatPercent(worst * 100)} when tightened (limit 1%), and the service step kept ${reached.length === 1 ? "it" : "them"} tight.`,
          value: worst * 100,
        }
  const rows = sources.map((_, i) => {
    const r = reached.find((x) => x.i === i)
    return r === undefined ? null : { target: r.target, reached: r.tension }
  })

  // Joints: per preloaded bolt, each pair of consecutive bodies its stack passes through.
  const pairIndex = new Map(input.contacts.map((c, p) => [c.interface as string, p]))
  const between = (a: BodyId, b: BodyId): { id: string; contact: number | null } | null => {
    for (const [id, bodies] of input.interfaceBodies) {
      const same = (bodies[0] === a && bodies[1] === b) || (bodies[0] === b && bodies[1] === a)
      if (!same) continue
      const p = pairIndex.get(id)
      if (p !== undefined) return { id, contact: p }
      if (input.bonded.has(id)) return { id, contact: null }
    }
    return null
  }
  // Each contact pair's slave nodes, owned by the nearest bolt whose stack crosses the pair.
  const bolts = sources.flatMap((s, i) =>
    s.connector.kind === "bolt" && s.stack !== null
      ? [{ s, i, stack: s.stack, at: s.connector.headAt, nut: s.connector.nutAt }]
      : [],
  )
  const crossing = new Map<number, typeof bolts>()
  for (const b of bolts)
    b.stack.layers.forEach((layer, k) => {
      const next = b.stack.layers[k + 1]
      if (next === undefined) return
      const j = between(layer.body, next.body)
      if (j?.contact === null || j === null) return
      crossing.set(j.contact, [...(crossing.get(j.contact) ?? []), b])
    })
  const pairZones = new Map<
    number,
    { first: ReadonlyMap<number, Zone>; last: ReadonlyMap<number, Zone> }
  >()
  for (const [p, crossers] of crossing) {
    const contact = input.contacts[p]
    const last = result.contact?.pairs[p]
    const was = first.contacts[p]
    if (contact === undefined || last === undefined || was === undefined) continue
    const areas = nodalAreas(input.mesh, contact.pair.sides[last.slave])
    const owner = new Map<number, number>()
    for (const n of last.nodes) {
      const x: Vec3 = [
        input.mesh.nodes[3 * n.node] ?? 0,
        input.mesh.nodes[3 * n.node + 1] ?? 0,
        input.mesh.nodes[3 * n.node + 2] ?? 0,
      ]
      let best = -1
      let bestDistance = Infinity
      for (const b of crossers) {
        const a = sub(b.nut, b.at)
        const off = vecLength(cross(sub(x, b.at), a)) / vecLength(a)
        if (off < bestDistance) {
          bestDistance = off
          best = b.i
        }
      }
      if (best >= 0) owner.set(n.node, best)
    }
    pairZones.set(p, { first: zones(was, areas, owner), last: zones(last, areas, owner) })
  }

  const joints: JointResult[] = []
  const notes: string[] = [
    "Each preload is applied as a force in a first step and then locked; the tightening torque, thread and under-head friction, embedding and relaxation are not modelled.",
  ]
  for (const r of reached) {
    const { s } = r
    const stack = s.stack
    if (stack === null) continue
    const textbook = textbookConstant(s, input.modulusOf)
    const tensionAfter = tensionOf(s, result.connectors[r.i])
    stack.layers.forEach((layer, k) => {
      const next = stack.layers[k + 1]
      if (next === undefined) return
      const j = between(layer.body, next.body)
      if (j === null) return
      const names: [string, string] = [input.bodyName(layer.body), input.bodyName(next.body)]
      const base = {
        itemId: s.planned.item.id as string,
        bolt: s.name,
        between: names,
        textbookConstant: textbook,
      }
      if (j.contact === null) {
        joints.push({
          ...base,
          kind: "bonded",
          clamp: null,
          state: null,
          jointConstant: null,
          slip: null,
        })
        notes.push(
          `The faces ${s.name} clamps between ${names[0]} and ${names[1]} are bonded, so they cannot separate in this model. A joint like this separates at an external tension of about F_i / (1 − C) per bolt, here ${kN(r.target / (1 - textbook))} (C = ${formatNumber(textbook, 2)} from the textbook frustum estimate).`,
        )
        return
      }
      const z = pairZones.get(j.contact)
      const before = z?.first.get(r.i)
      const after = z?.last.get(r.i)
      if (before === undefined || after === undefined) return
      const state: JointState =
        after.force <= SEPARATED * before.force || after.pressed === 0
          ? "separated"
          : after.pressed < (1 - OPENING) * before.pressed
            ? "opening"
            : "closed"
      const gained = tensionAfter - r.tension
      const lost = before.force - after.force
      const C =
        state === "closed" && Math.abs(gained + lost) > NO_CHANGE * r.target
          ? gained / (gained + lost)
          : null
      const pair = result.contact?.pairs[j.contact]
      const mu = input.contacts[j.contact]?.pair.friction ?? null
      joints.push({
        ...base,
        kind: "contact",
        clamp: { tightened: before.force, loaded: after.force },
        state,
        jointConstant: C,
        slip:
          mu === null || pair === undefined || !(pair.normalForce > 0)
            ? null
            : { friction: mu, utilisation: pair.shearForce / (mu * pair.normalForce) },
      })
      if (state === "separated")
        notes.push(
          `${s.name}'s joint between ${names[0]} and ${names[1]} separates under the service load: the clamp force near it falls from ${kN(before.force)} to ${kN(Math.max(after.force, 0))}, and the bolt carries ${kN(tensionAfter)}.`,
        )
      else if (state === "opening")
        notes.push(
          `${s.name}'s joint between ${names[0]} and ${names[1]} starts to open: it is pressed over ${formatPercent((1 - after.pressed / before.pressed) * 100)} less of the area round the bolt than when tightened, with ${kN(after.force)} of clamp force left.`,
        )
      if (C !== null && Number.isFinite(textbook) && Math.abs(C - textbook) > LOOSE * C)
        notes.push(
          `${s.name}'s joint constant is ${formatNumber(C, 2)} in the model and ${formatNumber(textbook, 2)} by the textbook frustum estimate: the plates are stiffer or softer than a simple joint, and the model's value governs.`,
        )
    })
  }
  const separated = joints.find((j) => j.state === "separated")
  const bonded = joints.find((j) => j.kind === "bonded")
  const separation: PreloadOutcome["separation"] =
    separated !== undefined
      ? {
          state: "separated",
          where: `${separated.bolt}'s joint between ${separated.between[0]} and ${separated.between[1]} separates`,
        }
      : bonded !== undefined
        ? {
            state: "unknown",
            why: `the faces ${bonded.bolt} clamps are bonded, so the model cannot show them separating`,
          }
        : joints.length === 0
          ? { state: "unknown", why: "no preloaded bolt clamps faces in contact" }
          : { state: "closed" }
  return { check, rows, joints, notes, separation }
}

const capital = (s: string) => (s === "" ? s : `${s[0]?.toUpperCase()}${s.slice(1)}`)
