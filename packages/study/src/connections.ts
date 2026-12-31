import {
  type BodyId,
  type ContactKind,
  type FaceId,
  type Interface,
  type InterfaceId,
  type ItemId,
  type Problem,
  type SuggestedFix,
  CONTACT_KIND,
  CONTACT_KINDS,
  commandText,
  formatNumber,
  interfaceDistance,
} from "@loadpath/contracts"
import { listWords } from "@loadpath/text"
import { bodyWords } from "./body-words"
import { ANALYSIS_KIND } from "./analysis-kinds"
import type { LoadedGeometry } from "./features"
import { CONTACT_STUDY } from "./kinds/contacts"
import type { Misfit } from "./kinds/contacts/types"
import { type ItemOf, type Study, type Target, itemsOf, loadedGeometry, targetFaces } from "./model"

/*
 * How the bodies of an assembly are joined (docs/specs/assemblies/02-connection-detection.md).
 * Import finds where they meet (GeometryIndex.interfaces); this module says, for each interface,
 * what solves and why, in words. Nothing is stored but the contact items a person or agent set:
 * every proposal is derived again from the geometry and the study.
 */

type ConnectionStatus = "default" | "proposed" | "set" | "unconfirmed"

export interface Connection {
  readonly interface: Interface
  /** The two bodies in words, in the order of the interface's bodies. */
  readonly between: readonly [string, string]
  readonly status: ConnectionStatus
  /** How the pair solves; null while unconfirmed (the run is refused). */
  readonly kind: ContactKind | null
  /** The command a confirmation sends; null when there is nothing to confirm. */
  readonly proposal: SuggestedFix | null
  /** One plain sentence: what was found and what solves. */
  readonly reason: string
  /** The contact item that set it; null for a default or a proposal. */
  readonly item: ItemId | null
  /** The Coulomb coefficient its item gave; null when none was given (frictionless) or no item. */
  readonly friction: number | null
}

/**
 * The friction coefficient a contact item gave, null for none. A coefficient of 0 is frictionless
 * too: CalculiX takes no `*FRICTION` with μ = 0 (spec 05 §3).
 */
const frictionOf = (item: ItemOf<"contact">): number | null => {
  const mu = "friction" in item.command ? item.command.friction : undefined
  return mu === undefined || mu === 0 ? null : mu
}

/** How far apart two bodies can be for Loadpath to propose joining them, mm (DECISIONS.md). */
export const proposalReach = (geometry: LoadedGeometry): number =>
  Math.max(0.05, 0.002 * geometry.diagonal)

const capital = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`
const mm = (v: number): string => `${formatNumber(v, 3)} mm`
export type { Misfit }

const mm2 = (v: number): string => `${formatNumber(Math.round(v))} mm²`

export const handleOf = (geometry: LoadedGeometry, id: BodyId): string =>
  geometry.index.bodies.find((b) => b.id === id)?.handle ?? id

/** The command that sets `kind` on an interface, naming its bodies by handle. */
const setCommand = (geometry: LoadedGeometry, i: Interface, kind: ContactKind): SuggestedFix => ({
  cmd: "contact.set",
  kind,
  between: [handleOf(geometry, i.bodies[0]), handleOf(geometry, i.bodies[1])],
})

/** Whether a person can set `kind` on an interface of this shape; null when they can. */
export const kindFits = (i: Interface, kind: ContactKind): Misfit | null =>
  CONTACT_STUDY[kind].fits(i)

interface Derived {
  readonly status: ConnectionStatus
  readonly kind: ContactKind | null
  readonly proposal: ContactKind | null
  readonly reason: string
}

/** What solves when nobody set the pair, by its shape (the default table of spec 02 §4). */
const byDefault = (i: Interface, a: string, b: string, reach: number): Derived => {
  const pair = `${capital(a)} and ${b}`
  const near = interfaceDistance(i) > reach
  const tooFar = `${pair} are ${mm(interfaceDistance(i))} apart, too far to bond without saying so, so they are not connected.`
  switch (i.shape) {
    case "coincident":
      return i.axis === undefined
        ? {
            status: "default",
            kind: "bonded",
            proposal: null,
            reason: `${pair} touch over ${mm2(i.area)} of face, so they are bonded as if glued or welded.`,
          }
        : {
            status: CONTACT_KIND.contact.available ? "proposed" : "default",
            kind: "bonded",
            proposal: CONTACT_KIND.contact.available ? "contact" : null,
            reason: `${capital(b)} fills the hole in ${a} exactly; bonded, so it cannot turn.`,
          }
    case "parallelGap":
      if (near) return { status: "default", kind: "free", proposal: null, reason: tooFar }
      return {
        status: "unconfirmed",
        kind: null,
        proposal: "bonded",
        reason:
          i.distance === 0
            ? `${pair} touch over ${mm2(i.area)} but are meshed apart: bond them where they touch?`
            : `${pair} are ${mm(i.distance)} apart over ${mm2(i.area)}: bond them across the gap?`,
      }
    case "coaxial":
      if (near) return { status: "default", kind: "free", proposal: null, reason: tooFar }
      return {
        status: "unconfirmed",
        kind: null,
        proposal: CONTACT_KIND.contact.available ? "contact" : "bonded",
        reason: CONTACT_KIND.contact.available
          ? `${capital(b)} sits in ${a} with ${mm(i.radialGap)} clearance all round: contact, so it can push but not pull?`
          : `${capital(b)} sits in ${a} with ${mm(i.radialGap)} clearance all round: bond it across the clearance, or leave it free if it turns?`,
      }
    case "point":
    case "line": {
      if (near) return { status: "default", kind: "free", proposal: null, reason: tooFar }
      // A line or point of touch closes under load once its pair holds the faces that press
      // (benchmarks hertz-cylinder-flat and hertz-sphere-flat), so both are proposed as contact.
      const contact = CONTACT_KIND.contact.available
      const where = i.shape === "line" ? "along a line" : "at a point"
      return {
        status: "unconfirmed",
        kind: null,
        proposal: contact ? "contact" : "free",
        reason: contact
          ? `${pair} touch only ${where}; bonding them there would make a singular joint, so set contact (they press but are not glued)?`
          : `${pair} touch only ${where}; bonding them there would make a singular joint, so leave them free (not joined)?`,
      }
    }
    case "overlap":
      return i.depth !== undefined
        ? {
            status: "unconfirmed",
            kind: null,
            proposal: CONTACT_KIND.shrinkFit.available ? "shrinkFit" : "bonded",
            reason: `${capital(b)} is ${mm(i.depth)} larger than its hole in ${a}: a press fit. Bond it as one part?`,
          }
        : {
            status: "unconfirmed",
            kind: null,
            proposal: null,
            reason: `${pair} share ${formatNumber(i.volume, 3)} mm³: the CAD has two parts in one place, and Loadpath does not fuse them.`,
          }
  }
}

/** Whether a side of a connection names body `k` of the interface: its faces there, or all of it. */
const sideNames = (
  geometry: LoadedGeometry,
  side: ReadonlySet<FaceId>,
  i: Interface,
  k: 0 | 1,
): boolean => {
  if (i.faces[k].some((f) => side.has(f))) return true
  const body = geometry.index.bodies.find((b) => b.id === i.bodies[k])
  return body !== undefined && body.faces.length > 0 && body.faces.every((f) => side.has(f))
}

/** The interfaces whose two bodies the two sides name, either way round. */
export const interfacesBetween = (
  geometry: LoadedGeometry,
  sides: readonly [Target, Target],
): readonly Interface[] => {
  const a = new Set(targetFaces(sides[0]))
  const b = new Set(targetFaces(sides[1]))
  return geometry.index.interfaces.filter(
    (i) =>
      (sideNames(geometry, a, i, 0) && sideNames(geometry, b, i, 1)) ||
      (sideNames(geometry, a, i, 1) && sideNames(geometry, b, i, 0)),
  )
}

type ContactItem = ItemOf<"contact">

const pairOf = (item: ContactItem): readonly [Target, Target] | null => {
  const [a, b] = item.targets
  return a === undefined || b === undefined || a.status === "lost" || b.status === "lost"
    ? null
    : [a, b]
}

/** The active contact item that set each interface: the last one naming it wins. */
const setters = (study: Study, geometry: LoadedGeometry): ReadonlyMap<InterfaceId, ContactItem> => {
  const by = new Map<InterfaceId, ContactItem>()
  for (const item of itemsOf(study, "contact")) {
    const pair = pairOf(item)
    if (item.suppressed || pair === null) continue
    for (const i of interfacesBetween(geometry, pair)) by.set(i.id, item)
  }
  return by
}

/** Every interface of the part, with what solves there and why. */
export const connectionsOf = (study: Study, geometry: LoadedGeometry): readonly Connection[] => {
  const reach = proposalReach(geometry)
  const set = setters(study, geometry)
  return geometry.index.interfaces.map((i): Connection => {
    const a = bodyWords(geometry, i.bodies[0])
    const b = bodyWords(geometry, i.bodies[1])
    const item = set.get(i.id)
    if (item !== undefined)
      return {
        interface: i,
        between: [a, b],
        status: "set",
        kind: item.command.kind,
        proposal: null,
        reason: CONTACT_STUDY[item.command.kind].sentence(
          i,
          `${capital(a)} and ${b}`,
          frictionOf(item),
        ),
        item: item.id,
        friction: frictionOf(item),
      }
    const d = byDefault(i, a, b, reach)
    return {
      interface: i,
      between: [a, b],
      status: d.status,
      kind: d.kind,
      proposal: d.proposal === null ? null : setCommand(geometry, i, d.proposal),
      reason: d.reason,
      item: null,
      friction: null,
    }
  })
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/**
 * "3 bodies, 2 connections found (1 bonded, 1 to confirm): run study.check for the list", for the
 * import reply of an assembly; nothing for one body.
 */
export const connectionsFound = (study: Study): { readonly connections?: string } => {
  const geometry = loadedGeometry(study)
  if (geometry === null || geometry.index.bodies.length < 2) return {}
  const all = connectionsOf(study, geometry)
  const settled = all.filter((c) => c.status !== "unconfirmed" && c.status !== "proposed")
  const tally = [
    ...CONTACT_KINDS.map(
      (k) => [settled.filter((c) => c.kind === k).length, CONTACT_STUDY[k].tally] as const,
    ),
    [all.length - settled.length, "to confirm"] as const,
  ]
  const parts = tally.filter(([n]) => n > 0).map(([n, words]) => `${n} ${words}`)
  return {
    connections: `${count(geometry.index.bodies.length, "body", "bodies")}, ${count(all.length, "connection", "connections")} found${parts.length === 0 ? "" : ` (${parts.join(", ")})`}: run ${commandText({ cmd: "study.check" })} for the list.`,
  }
}

/**
 * How each pair of bodies solves, in words, for the run log: "the root half and the tip half",
 * "bonded". Nothing for one body; a pair nobody confirmed does not run, so it is left out.
 */
export const connectionWords = (
  study: Study,
): { readonly connections?: readonly { readonly between: string; readonly kind: string }[] } => {
  const geometry = loadedGeometry(study)
  if (geometry === null || geometry.index.bodies.length < 2) return {}
  return {
    connections: connectionsOf(study, geometry).flatMap((c) =>
      c.kind === null
        ? []
        : [{ between: `${c.between[0]} and ${c.between[1]}`, kind: CONTACT_STUDY[c.kind].tally }],
    ),
  }
}

/**
 * The result's note on pairs bonded only because they touch, naming them all in one sentence, and
 * what to set if a joint can open or slip. Contact is offered only where the study can solve it.
 */
export const gluedNotes = (study: Study, geometry: LoadedGeometry): readonly string[] => {
  const glued = connectionsOf(study, geometry).filter(
    (c) => c.item === null && c.kind !== null && CONTACT_STUDY[c.kind].joins,
  )
  if (glued.length === 0) return []
  const pairs = glued.map((c) => c.between.join(" and ")).join("; ")
  const said =
    glued.length === 1
      ? `${capital(pairs)} touch, so they were solved as glued together.`
      : `These pairs touch, so they were solved as glued together: ${pairs}.`
  return [
    ANALYSIS_KIND[study.analysis.type].contact
      ? `${said} If ${glued.length === 1 ? "the joint" : "a joint"} can open or slip, set it to contact.`
      : said,
  ]
}

/** How far apart a tie's two sides are, mm: the gap, or how deep a press fit overlaps. */
const tieGap = (i: Interface): number => Math.abs(interfaceDistance(i))

/** A bonded pair whose meshes do not share nodes, so the solve ties them. */
const needsTie = (c: Connection): boolean =>
  c.kind !== null && CONTACT_STUDY[c.kind].joins && c.interface.shape !== "coincident"

/** A pair the solve ties: its two bodies' faces, the gap between them and the item that set it. */
export interface TiedPair {
  readonly between: readonly [string, string]
  readonly faces: Interface["faces"]
  /** mm */
  readonly gap: number
  readonly item: ItemId | null
}

/** Every bonded pair whose meshes do not share nodes: what the solve ties across a gap. */
export const tiedPairs = (study: Study, geometry: LoadedGeometry): readonly TiedPair[] =>
  connectionsOf(study, geometry).flatMap((c) =>
    needsTie(c)
      ? [{ between: c.between, faces: c.interface.faces, gap: tieGap(c.interface), item: c.item }]
      : [],
  )

/** The bodies each body is joined to in the solve: bonded where they touch or where a tie holds. */
export const joinedBodies = (
  connections: readonly Connection[],
  /** Count contact pairs as joining too: they hold a body when they press (spec 05). */
  throughContact = false,
): ReadonlyMap<BodyId, BodyId[]> => {
  const joined = new Map<BodyId, BodyId[]>()
  for (const c of connections) {
    if (c.kind === null) continue
    const study = CONTACT_STUDY[c.kind]
    if (!study.joins && !(throughContact && study.oneSided)) continue
    const [a, b] = c.interface.bodies
    joined.set(a, [...(joined.get(a) ?? []), b])
    joined.set(b, [...(joined.get(b) ?? []), a])
  }
  return joined
}

const bodyFaces = (geometry: LoadedGeometry, ids: readonly BodyId[]): FaceId[] =>
  geometry.index.bodies.filter((b) => ids.includes(b.id)).flatMap((b) => b.faces)

/**
 * The problems of how the bodies meet: a pair nobody confirmed blocks the run, an overlap nobody
 * explained is refused, a connection whose bodies no longer meet is refused, and pairs import did
 * not check are said.
 */
export const connectionChecks = (study: Study): readonly Problem[] => {
  const geometry = loadedGeometry(study)
  if (geometry === null) return []
  const connections = connectionsOf(study, geometry)
  const reach = proposalReach(geometry)
  const problems: Problem[] = connections.flatMap((c): Problem[] => {
    const faces = [...c.interface.faces[0], ...c.interface.faces[1]]
    if (c.status === "unconfirmed" && c.interface.shape === "overlap" && c.proposal === null)
      return [
        {
          code: "BodiesOverlap",
          severity: "error",
          message: c.reason,
          fix: "Fix the CAD so the parts only touch (bodies that touch are bonded where they touch), then import it again.",
          faces: bodyFaces(geometry, c.interface.bodies),
        },
      ]
    if (c.status === "unconfirmed")
      return [
        {
          code: "ConnectionUnconfirmed",
          severity: "error",
          message: c.reason,
          fix:
            c.proposal === null
              ? "Say how they meet with contact.set."
              : `Confirm with ${commandText(c.proposal)}, or set another kind with contact.set.`,
          faces,
          ...(c.proposal === null ? {} : { command: c.proposal }),
        },
      ]
    const kind = c.kind === null ? null : CONTACT_STUDY[c.kind]
    const itemOf = c.item === null ? {} : { items: [c.item] }
    if (kind?.oneSided === true && !ANALYSIS_KIND[study.analysis.type].contact)
      return [
        {
          code: "KindNotAvailable",
          severity: "error",
          message: `${c.reason} A ${ANALYSIS_KIND[study.analysis.type].title.toLowerCase()} study cannot model contact, and Loadpath does not quietly glue the pair instead.`,
          fix: `Run a ${ANALYSIS_KIND.static.title.toLowerCase()} study for contact, or set the pair to bonded if glued is what you mean.`,
          faces,
          ...itemOf,
        },
      ]
    if (c.status === "set" && kind?.oneSided === true && c.friction === null)
      return [
        {
          code: "FrictionNotGiven",
          severity: "warning",
          message: `${capital(c.between[0])} and ${c.between[1]} are solved frictionless, because no friction coefficient was given: nothing but the supports stops them sliding over each other.`,
          fix: "If the surfaces grip, give their friction coefficient with contact.set (friction, 0 to 1). Loadpath never guesses one.",
          faces,
          ...itemOf,
        },
      ]
    if (needsTie(c) && !ANALYSIS_KIND[study.analysis.type].ties)
      return [
        {
          code: "KindNotAvailable",
          severity: "error",
          message: `${c.reason} Their meshes do not share nodes, and only a static study can bond them across the gap yet.`,
          fix: "Run a static study, or change the CAD so the parts touch.",
          faces,
          ...(c.item === null ? {} : { items: [c.item] }),
        },
      ]
    if (needsTie(c) && c.status === "set" && tieGap(c.interface) > reach)
      return [
        {
          code: "TieGapTooLarge",
          severity: "warning",
          message: `${capital(c.between[0])} and ${c.between[1]} are ${mm(tieGap(c.interface))} apart: bonding them adds stiffness the CAD does not have.`,
          fix: "Close the gap in the CAD if they are joined, or leave them free.",
          faces,
          ...(c.item === null ? {} : { items: [c.item] }),
        },
      ]
    if (c.status === "proposed" && c.proposal !== null)
      return [
        {
          code: "ConnectionProposed",
          severity: "warning",
          message: c.reason,
          fix: `Set ${commandText(c.proposal)} if it should, or leave it bonded.`,
          faces,
          command: c.proposal,
        },
      ]
    return []
  })
  return [...problems, ...lostConnections(study, geometry), ...unchecked(geometry)]
}

/** Contact items whose two sides no longer share an interface (after a re-import, say). */
const lostConnections = (study: Study, geometry: LoadedGeometry): readonly Problem[] =>
  itemsOf(study, "contact").flatMap((item): Problem[] => {
    const pair = pairOf(item)
    if (item.suppressed || (pair !== null && interfacesBetween(geometry, pair).length > 0))
      return []
    return [
      {
        code: "NoInterface",
        severity: "error",
        message: `The parts ${item.command.name ?? "this connection"} joins no longer meet, so it joins nothing.`,
        fix: `Remove it with ${commandText({ cmd: "item.remove", id: item.id })}, or set the connection again on parts that meet.`,
        items: [item.id],
      },
    ]
  })

const unchecked = (geometry: LoadedGeometry): readonly Problem[] => {
  const pairs = geometry.index.unchecked ?? []
  if (pairs.length === 0) return []
  const words = pairs.map(([a, b]) => `${bodyWords(geometry, a)} and ${bodyWords(geometry, b)}`)
  return [
    {
      code: "ConnectionsUnchecked",
      severity: "warning",
      message: `Import ran out of time before checking whether ${listWords(words)} meet, so any connection there is not listed.`,
      fix: "Check those parts by eye; if they touch, import a file with fewer parts or ask for the pair with contact.set.",
      faces: bodyFaces(
        geometry,
        pairs.flatMap((p) => [...p]),
      ),
    },
  ]
}
