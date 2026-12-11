import {
  type InterfaceResult,
  type ResultSummary,
  type Vec3,
  formatNumber,
  formatPercent,
} from "@loadpath/contracts"
import type { VolumeMesh } from "@loadpath/mesher-gmsh"
import type { ContactOutput, PointForce } from "@loadpath/solver-calculix"
import { type LoadedGeometry, bodyWords } from "@loadpath/study"
import { Brand } from "effect"
import type { ContactInterface } from "./interfaces.ts"
import { regionAt } from "./regions.ts"

/*
 * The contact trust checks (docs/specs/assemblies/05-contact.md §7, PRD bolted assemblies §8):
 * every step reached its whole load; the faces sink into each other by at most 0.1% of an
 * element (1% with a caveat; more is solved once again with a stiffer contact, then refused); the
 * contact-element count is steady at the end; no body leans on the stabilising springs Loadpath
 * added for more than 0.1% of the load; and, when the mesh was refined, each pair ends the same
 * way on both meshes. How a pair ends (closed, sliding, open) is the physical outcome and never
 * fails the run on its own: an opened joint is a valid answer to a question about the joint.
 */

type Check = ResultSummary["quality"]["checks"][number]

/** Overlap as a share of the element size: pass at or below, warn up to WARN, then stiffen or refuse. */
const OVERLAP_PASS = 1e-3
const OVERLAP_WARN = 1e-2
/** Stabilising springs may carry at most this share of the load (spec 05 §7). */
const STABILISED_LIMIT = 1e-3
/** Cut-backs past this many make the convergence part a caveat (spec 05 §7). */
const CUTBACK_WARN = 5
/** A pressed node is at the friction limit when its shear is this share of μ p or more. */
const SLIP_SHARE = 0.99
/** The pair's force and area may move this much between meshes before it is said. */
const FORCE_CHANGE = 0.02
const AREA_CHANGE = 0.1

/** What one pass of a contact solve came to: only `judgeContact` makes one. */
export type ContactOutcome = Brand.Branded<ContactJudgement, "ContactOutcome">
const asOutcome = Brand.nominal<ContactOutcome>()

interface ContactJudgement {
  /** The `contact` quality check. */
  readonly check: Check
  /** Why the run gives no numbers, in words, with the fix; null when it does. */
  readonly refusal: { readonly headline: string; readonly detail: string } | null
  /** Overlap past 1% on a first solve: solve once more with the contact ten times stiffer. */
  readonly stiffen: boolean
  /** The contact pairs, as the summary lists them. */
  readonly interfaces: readonly InterfaceResult[]
  readonly increments: { taken: number; cutbacks: number; steps: number; penaltyRaised: boolean }
  /** The forces each pair passes to its two bodies, for their balance. */
  readonly bodyForces: readonly { readonly body: number; readonly force: PointForce }[]
  /** Verdict notes: what each pair carries, and the assumptions it was solved under. */
  readonly notes: readonly string[]
}

/** Where things are on the solved model, in words and body numbers. */
export interface ContactPlaces {
  /** The place in words: "the corner where …". */
  readonly region: (p: Vec3) => string
  /** A mesh body in words: "the upper block". */
  readonly nameOf: (body: number) => string
  readonly nodeAt: (node: number) => Vec3
  readonly bodyOfNode: (node: number) => number
  readonly bodyOfElement: (element: number) => number
}

/** The places of a solved mesh of `geometry`. */
export const placesOf = (
  geometry: LoadedGeometry,
  mesh: VolumeMesh,
  globalSize: number,
): ContactPlaces => {
  const body = bodyOfNode(mesh)
  return {
    region: (p) => regionAt(geometry, mesh, p, globalSize).name,
    nameOf: (b) => {
      const id = mesh.bodies.ids[b]
      return id === undefined ? "a body" : bodyWords(geometry, id)
    },
    nodeAt: (n) => nodeAt(mesh, n),
    bodyOfNode: (n) => body[n] ?? 0,
    bodyOfElement: (e) => mesh.bodies.elementBody[e] ?? 0,
  }
}

export interface ContactInput {
  readonly places: ContactPlaces
  readonly contacts: readonly ContactInterface[]
  readonly output: ContactOutput
  /** Every applied nodal load: their magnitudes sum to the load the springs are measured against. */
  readonly nodalLoads: ReadonlyMap<number, Vec3>
  /** The bolts' preloads, N, summed: a load the springs are measured against too. */
  readonly preloads: number
  /** Whether this solve already had the stiffened contact. */
  readonly penaltyRaised: boolean
  /** The same study's pass on the coarser mesh, when the mesh was refined. */
  readonly coarser: ContactOutcome | null
}

const capital = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`
const kN = (n: number): string =>
  Math.abs(n) >= 1000 ? `${formatNumber(n / 1000, 3)} kN` : `${formatNumber(n, 3)} N`

const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]

/** The force on its central axis: the point nearest the origin whose moment matches CF's. */
const onAxis = (force: Vec3, moment: Vec3): PointForce => {
  const f2 = force[0] ** 2 + force[1] ** 2 + force[2] ** 2
  const p = cross(force, moment)
  return { at: f2 > 0 ? [p[0] / f2, p[1] / f2, p[2] / f2] : [0, 0, 0], force }
}

/** Each node's mesh body: the body of the first element that uses it. */
const bodyOfNode = (mesh: VolumeMesh): Int32Array => {
  const out = new Int32Array(mesh.nodes.length / 3).fill(-1)
  const { elementBody } = mesh.bodies
  for (let e = 0; e < elementBody.length; e++)
    for (let k = 0; k < 10; k++) {
      const n = mesh.elements[10 * e + k] ?? 0
      if (out[n] === -1) out[n] = elementBody[e] ?? 0
    }
  return out
}

const nodeAt = (mesh: VolumeMesh, n: number): Vec3 => [
  mesh.nodes[3 * n] ?? NaN,
  mesh.nodes[3 * n + 1] ?? NaN,
  mesh.nodes[3 * n + 2] ?? NaN,
]

/** Judge one pass of a contact solve. Every contact number a summary shows comes through here. */
export const judgeContact = (input: ContactInput): ContactOutcome => {
  const { contacts, output } = input
  const { region, nameOf } = input.places
  const at = input.places.nodeAt

  const pairs = contacts.map((c, i) => {
    const r = output.pairs[i]
    if (r === undefined) throw new Error(`contact pair ${i + 1} has no result`)
    const mu = c.pair.friction
    const pressed = r.nodes.filter((n) => n.pressure > 0)
    const sliding =
      mu === null ? [] : pressed.filter((n) => n.shear >= SLIP_SHARE * mu * n.pressure)
    // The deepest overlap as a share of the local element: each node against its own size.
    const deepest = r.nodes.reduce<(typeof r.nodes)[number] | null>(
      (a, b) => (a === null || -b.opening / b.size > -a.opening / a.size ? b : a),
      null,
    )
    const peak = pressed.reduce<(typeof pressed)[number] | null>(
      (a, b) => (a === null || b.pressure > a.pressure ? b : a),
      null,
    )
    const open = r.area === 0 || pressed.length === 0
    const state: NonNullable<InterfaceResult["contact"]>["state"] = open
      ? "open"
      : sliding.length === pressed.length && mu !== null
        ? "sliding"
        : "closed"
    const fraction = deepest === null ? 0 : Math.max(0, -deepest.opening) / deepest.size
    const slaveBody = input.places.bodyOfNode(r.nodes[0]?.node ?? 0)
    const masterSide = c.pair.sides[r.slave === 0 ? 1 : 0]
    const [masterElement] = masterSide[0] ?? [0]
    const masterBody = input.places.bodyOfElement(masterElement)
    return {
      c,
      r,
      mu,
      state,
      fraction,
      slaveBody,
      masterBody,
      result: {
        between: c.between,
        kind: "contact",
        overlap: null,
        contact: {
          friction: mu,
          state,
          normalForce: r.normalForce,
          shearForce: r.shearForce,
          area: r.area,
          closedShare: r.nodes.length === 0 ? 0 : pressed.length / r.nodes.length,
          slidingShare: pressed.length === 0 ? 0 : sliding.length / pressed.length,
          peakPressure:
            peak === null
              ? null
              : {
                  value: peak.pressure,
                  at: at(peak.node),
                  region: region(at(peak.node)),
                },
          maxOverlap: {
            fraction,
            at: deepest === null ? [0, 0, 0] : at(deepest.node),
            region: deepest === null ? "" : region(at(deepest.node)),
          },
          slope: r.slope,
        },
      } satisfies InterfaceResult,
    }
  })

  // Increments: ccx refuses to finish a step it cannot converge (ContactNotConverged, before here).
  const taken = output.steps.reduce((s, x) => s + x.increments, 0)
  const cutbacks = output.steps.reduce((s, x) => s + x.cutbacks, 0)
  const increments = {
    taken,
    cutbacks,
    steps: output.steps.length,
    penaltyRaised: input.penaltyRaised,
  }
  const stepWords = output.steps.length === 1 ? "" : ` over ${output.steps.length} steps`

  // Overlap.
  const worst = pairs.reduce<(typeof pairs)[number] | null>(
    (a, b) => (a === null || b.fraction > a.fraction ? b : a),
    null,
  )
  const overlap = worst?.fraction ?? 0
  const overlapWords =
    worst === null
      ? ""
      : `the faces sink into each other by at most ${formatPercent(overlap * 100)} of an element, at ${worst.result.contact.maxOverlap.region}`

  // Chatter: the contact-element count still changing over the last iterations.
  const last = output.lastCounts.slice(-3)
  const chatter = last.length >= 2 && new Set(last).size > 1

  // Stabilising springs.
  const loadScale =
    [...input.nodalLoads.values()].reduce((s, f) => s + Math.hypot(...f), 0) + input.preloads
  const leaning = output.stabilised
    .map((s) => ({ s, share: loadScale > 0 ? s.springForce / loadScale : 0 }))
    .filter((x) => x.share > STABILISED_LIMIT)

  // The same pairs on the coarser mesh.
  const before = input.coarser
  const changed =
    before === null
      ? []
      : pairs.flatMap((p, i) => {
          const was = before.interfaces[i]?.contact
          if (was === undefined) return []
          const now = p.result.contact
          const scale = Math.max(now.normalForce, was.normalForce, 1e-9)
          const moved =
            was.state !== now.state ||
            Math.abs(now.normalForce - was.normalForce) > FORCE_CHANGE * scale ||
            Math.abs(now.area - was.area) > AREA_CHANGE * Math.max(now.area, was.area, 1e-9)
          return moved
            ? [
                `${p.c.between[0]} and ${p.c.between[1]} went from ${was.state}, ${kN(was.normalForce)} over ${formatNumber(was.area, 3)} mm², to ${now.state}, ${kN(now.normalForce)} over ${formatNumber(now.area, 3)} mm²`,
              ]
            : []
        })

  const stiffen = overlap > OVERLAP_WARN && !input.penaltyRaised
  const refusal = ((): ContactJudgement["refusal"] => {
    const lean = leaning[0]
    if (lean !== undefined) {
      const b = input.places.bodyOfNode(lean.s.nodes[0] ?? 0)
      const name = nameOf(b)
      const held = pairs.filter((p) => p.slaveBody === b || p.masterBody === b)
      const frictional = held.find((p) => p.mu !== null)
      const share = formatPercent(lean.share * 100)
      const other = (p: (typeof pairs)[number]) =>
        nameOf(p.slaveBody === b ? p.masterBody : p.slaveBody)
      // Every pair of the body stayed open: the contact never formed, so nothing but the springs
      // ever held it (measured: a sphere resting on a flat at one point, hertz-sphere-flat).
      const [first] = held
      if (first !== undefined && held.every((p) => p.state === "open"))
        return {
          headline: `No result: the contact with ${name} never closed.`,
          detail: `${capital(name)} never came into contact with ${other(first)}: it is held only by the stabilising springs Loadpath added (they carry ${share} of the load; limit 0.1%). CalculiX's contact does not close from a single point of touch under a force; start the bodies touching over an area, or hold ${name} with a support.`,
        }
      return frictional !== undefined
        ? {
            headline: `No result: ${name} slides.`,
            detail: `${capital(name)} slides on ${nameOf(frictional.slaveBody === b ? frictional.masterBody : frictional.slaveBody)}: friction of ${formatNumber(frictional.mu ?? 0, 3)} cannot hold the load, and only the stabilising springs Loadpath added keep it in place (they carry ${share} of the load; limit 0.1%). Hold it with a support, raise the clamping force, or check the friction coefficient.`,
          }
        : {
            headline: `No result: nothing holds ${name}.`,
            detail: `${capital(name)} is held only by the stabilising springs Loadpath added (they carry ${share} of the load; limit 0.1%): frictionless contact pushes but cannot stop it sliding. Add a support that holds it sideways, or give the contact's friction coefficient if the surfaces grip.`,
          }
    }
    if (overlap > OVERLAP_WARN && input.penaltyRaised && worst !== null)
      return {
        headline: "No result: the contact faces sink too far into each other.",
        detail: `${capital(worst.c.between[0])} sinks into ${worst.c.between[1]} by ${formatPercent(overlap * 100)} of an element at ${worst.result.contact.maxOverlap.region}, even after Loadpath made the contact ten times stiffer and solved again (limit 1%). A contact this soft converges to a wrong answer. Refine the mesh where they touch.`,
      }
    return null
  })()

  const parts = [
    `Converged in ${taken} increment${taken === 1 ? "" : "s"}${stepWords}${cutbacks > 0 ? ` with ${cutbacks} cut-back${cutbacks === 1 ? "" : "s"}` : ""}`,
    overlapWords,
    ...(input.penaltyRaised ? ["after one re-solve with the contact ten times stiffer"] : []),
    ...(output.stabilised.length === 0
      ? []
      : [
          `the stabilising springs on ${output.stabilised.map((s) => nameOf(input.places.bodyOfNode(s.nodes[0] ?? 0))).join(" and ")} carry ${formatPercent((Math.max(...output.stabilised.map((s) => s.springForce)) / Math.max(loadScale, 1e-30)) * 100)} of the load (limit 0.1%)`,
        ]),
  ]
  const warnings = [
    ...(cutbacks > CUTBACK_WARN
      ? [`it needed ${cutbacks} cut-backs (more than ${CUTBACK_WARN})`]
      : []),
    ...(overlap > OVERLAP_PASS && overlap <= OVERLAP_WARN
      ? [`the overlap is above 0.1% of an element (limit 1%)`]
      : []),
    ...(chatter && worst !== null
      ? [
          `contact was still switching on and off in the last iterations, near ${worst.result.contact.maxOverlap.region}`,
        ]
      : []),
    ...(changed.length > 0 ? [`on the finer mesh ${changed.join("; ")}`] : []),
  ]
  const status: Check["status"] =
    refusal !== null || stiffen ? "fail" : warnings.length > 0 ? "warn" : "pass"
  const message =
    refusal !== null
      ? refusal.detail
      : warnings.length > 0
        ? `Trusted with caveats: ${warnings.join("; ")}. ${parts.filter((p) => p !== "").join("; ")}.`
        : `${parts.filter((p) => p !== "").join("; ")}.`
  const check: Check = { id: "contact", status, message, value: overlap * 100 }

  const notes = pairs.map((p) => {
    const pair = `${capital(p.c.between[0])} and ${p.c.between[1]}`
    const friction =
      p.mu === null
        ? "frictionless, because no friction coefficient was given"
        : `friction ${formatNumber(p.mu, 3)} as given`
    const carries =
      p.state === "open"
        ? `${pair} have separated: they no longer touch`
        : `Contact between ${p.c.between[0]} and ${p.c.between[1]} carries ${kN(p.r.normalForce)}${p.r.shearForce > 1e-6 * p.r.normalForce ? ` and ${kN(p.r.shearForce)} across` : ""} over ${formatNumber(p.r.area, 3)} mm²${p.state === "sliding" ? ", sliding" : p.result.contact.slidingShare > 0 ? `, ${formatPercent(p.result.contact.slidingShare * 100)} of it at the friction limit` : ""}`
    return `${carries} (${friction}; penalty contact, slope ${formatNumber(p.r.slope, 3)} N/mm³ from the softer side's modulus and the element size).`
  })

  return asOutcome({
    check,
    refusal,
    stiffen,
    interfaces: pairs.map((p) => p.result),
    increments,
    bodyForces: pairs.flatMap((p) => {
      if (p.state === "open") return []
      const f = onAxis(p.r.force, p.r.moment)
      return [
        { body: p.slaveBody, force: f },
        { body: p.masterBody, force: { at: f.at, force: [-f.force[0], -f.force[1], -f.force[2]] } },
      ]
    }),
    notes,
  })
}
