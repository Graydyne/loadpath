import {
  type BodyId,
  type Vec3,
  ANALYSIS_TITLE,
  type FaceId,
  type LoadpathError,
  type Problem,
  commandText,
  loadpathError,
  sub,
  vecLength,
} from "@loadpath/contracts"
import { listWords } from "@loadpath/text"
import { Result } from "effect"
import { ANALYSIS_KIND } from "../../analysis-kinds"
import { bodyWords } from "../../body-words"
import { connectionsOf, tiedPairs } from "../../connections"
import { CONTACT_STUDY } from "../contacts"
import { itemLabel } from "../../describe"
import type { LoadedGeometry } from "../../features"
import { connectorStudyOf } from "../connectors"
import type { ConnectorPlan } from "./types"
import {
  type ItemOf,
  type Study,
  type Target,
  itemsOf,
  loadedGeometry,
  targetFaces,
} from "../../model"
import { faceName } from "../../places"

/*
 * Connectors in the study (assemblies specs 07 and 08): what each connector item solves as, worked
 * out again from the geometry on every check and run, and the problems that stop a run.
 */

type ConnectorItem = ItemOf<"connector">

/** A connector item with what it solves as. */
export interface PlannedConnector {
  readonly item: ConnectorItem
  /** Its name in the tree: the author's, else "Bolt-1". */
  readonly name: string
  readonly plan: ConnectorPlan
}

/** What a connector item solves as now, or why it cannot. */
export const planOf = (
  item: ConnectorItem,
  geometry: LoadedGeometry,
): Result.Result<ConnectorPlan, LoadpathError> => {
  const entry = connectorStudyOf(item.command)
  const lost = item.targets.find((t) => t.status !== "ok")
  if (lost !== undefined)
    return Result.fail(
      loadpathError(
        "SelectorUnresolved",
        `${itemLabel(item)} is on faces the part no longer has as they were.`,
        `Confirm its faces again, or remove it with ${commandText({ cmd: "item.remove", id: item.id })}.`,
      ),
    )
  if (entry.plan === null)
    return Result.fail(
      loadpathError(
        "KindNotAvailable",
        `This build cannot solve ${itemLabel(item)} yet.`,
        "Suppress or remove it; a later Loadpath build adds it.",
      ),
    )
  return entry.plan(item.command, item.targets, geometry)
}

/** Every active connector with its plan, or the first one that cannot run, in words. */
export const connectorPlans = (
  study: Study,
  geometry: LoadedGeometry,
): Result.Result<readonly PlannedConnector[], LoadpathError> => {
  const out: PlannedConnector[] = []
  for (const item of itemsOf(study, "connector")) {
    if (item.suppressed) continue
    const blocked = connectorStudyOf(item.command).blocked(item.command)
    if (blocked !== null)
      return Result.fail(loadpathError("KindNotAvailable", blocked.message, blocked.fix))
    const plan = planOf(item, geometry)
    if (Result.isFailure(plan)) return Result.fail(plan.failure)
    out.push({ item, name: item.command.name ?? itemLabel(item), plan: plan.success })
  }
  return Result.succeed(out)
}

/** The faces a plan's spiders hold rigid (a bolt's are the faces its head and nut bear on). */
export const heldFaces = (plan: ConnectorPlan): readonly FaceId[] => {
  switch (plan.kind) {
    case "spring":
      return [...plan.from, ...plan.to]
    case "rigid":
      return plan.groups.flat()
    case "bolt":
      return plan.stacks.flatMap((s) => [s.head.face, s.nut.face])
  }
}

/** A face a connector holds: all of it, or a bearing ring round a hole in it. */
interface Hold {
  readonly face: FaceId
  readonly ring: { readonly centre: Vec3; readonly outer: number } | null
}
interface Claim extends Hold {
  readonly by: string
}

const holds = (plan: ConnectorPlan): readonly Hold[] =>
  plan.kind === "bolt"
    ? plan.stacks.flatMap((s) =>
        [s.head, s.nut].map((b) => ({ face: b.face, ring: { centre: b.centre, outer: b.outer } })),
      )
    : heldFaces(plan).map((face) => ({ face, ring: null }))

/** Who already holds part of `h`: a whole face, or a ring that overlaps it. */
const clashing = (claimed: ReadonlyMap<FaceId, readonly Claim[]>, h: Hold): string | undefined =>
  (claimed.get(h.face) ?? []).find(
    (c) =>
      c.ring === null ||
      h.ring === null ||
      vecLength(sub(c.ring.centre, h.ring.centre)) < c.ring.outer + h.ring.outer,
  )?.by

/** The pairs of bodies each plan joins, for the check that every body is held. */
export const connectorJoins = (
  study: Study,
  geometry: LoadedGeometry,
): readonly (readonly BodyId[])[] =>
  itemsOf(study, "connector").flatMap((item) => {
    if (item.suppressed) return []
    const plan = planOf(item, geometry)
    if (Result.isFailure(plan)) return []
    const groups: readonly (readonly FaceId[])[] =
      plan.success.kind === "bolt"
        ? plan.success.stacks.map((s) => [...s.holes, s.head.face, s.nut.face])
        : [heldFaces(plan.success)]
    return groups.map((faces) =>
      geometry.index.bodies.filter((b) => b.faces.some((f) => faces.includes(f))).map((b) => b.id),
    )
  })

/** One row name per bolt of a plan: "Bolt-1", or "Bolt-1, 2 of 4" for a pattern. */
export const boltNames = (name: string, count: number): readonly string[] =>
  count === 1 ? [name] : Array.from({ length: count }, (_, k) => `${name}, ${k + 1} of ${count}`)

/** Where a bolt is in words: "through the bracket and the base, at the hole in the top of …". */
export const stackWords = (
  geometry: LoadedGeometry,
  stack: { readonly bodies: readonly BodyId[]; readonly holes: readonly FaceId[] },
): string => {
  const [first] = stack.holes
  return `through ${listWords(stack.bodies.map((b) => bodyWords(geometry, b)))}${first === undefined ? "" : `, at ${faceName(geometry.places, first)}`}`
}

/**
 * The problems of the study's connectors: one that cannot solve (lost faces, holes that do not
 * line up), one whose faces something else already holds, and a bolt across contact without a
 * preload.
 */
export const connectorChecks = (study: Study): readonly Problem[] => {
  const geometry = loadedGeometry(study)
  if (geometry === null) return []
  const supported = new Map<FaceId, string>()
  for (const s of itemsOf(study, "support"))
    if (!s.suppressed && s.target.status !== "lost" && s.target.selector.by !== "patch")
      for (const f of targetFaces(s.target)) supported.set(f, `${itemLabel(s)} holds it`)
  for (const t of tiedPairs(study, geometry))
    for (const f of t.faces.flat())
      supported.set(f, `the bond between ${t.between[0]} and ${t.between[1]} holds it`)
  const problems: Problem[] = []
  const active = itemsOf(study, "connector").filter((i) => !i.suppressed)
  if (active.length > 0 && !ANALYSIS_KIND[study.analysis.type].connectors)
    problems.push({
      code: "KindNotAvailable",
      severity: "error",
      message: `This build solves springs, rigid links and bolts in a static study only, and this is a ${ANALYSIS_TITLE[study.analysis.type].toLowerCase()} study.`,
      fix: "Run a static study, or suppress the connectors.",
      items: active.map((i) => i.id),
    })
  const claimed = new Map<FaceId, Claim[]>()
  for (const item of itemsOf(study, "connector")) {
    if (item.suppressed) continue
    const blocked = connectorStudyOf(item.command).blocked(item.command)
    if (blocked !== null) {
      problems.push({
        code: "KindNotAvailable",
        severity: "error",
        message: `${itemLabel(item)}: ${blocked.message}`,
        fix: blocked.fix,
        items: [item.id],
      })
      continue
    }
    const plan = planOf(item, geometry)
    if (Result.isFailure(plan)) {
      const e = plan.failure
      problems.push({
        code:
          e._tag === "HolesNotCoaxial" ||
          e._tag === "SelectorUnresolved" ||
          e._tag === "KindNotAvailable"
            ? e._tag
            : "ConnectorMisfit",
        severity: "error",
        message: `${itemLabel(item)}: ${e.message}`,
        fix: e.fix,
        items: [item.id],
        faces: item.targets.flatMap((t: Target) =>
          t.status === "lost" ? [] : [...targetFaces(t)],
        ),
      })
      continue
    }
    const unclamped = unclampedContact(item, plan.success, geometry, study)
    if (unclamped !== null) problems.push(unclamped)
    const held = holds(plan.success)
    const clash = held
      .map((h) => ({ h, by: supported.get(h.face) ?? clashing(claimed, h) }))
      .find((c) => c.by !== undefined)
    if (clash !== undefined) {
      problems.push({
        code: "ConnectorOnSupportedFace",
        severity: "error",
        message: `${itemLabel(item)} holds ${faceName(geometry.places, clash.h.face)} rigid${clash.h.ring === null ? "" : " round a hole"}, but ${clash.by ?? "something"} already: a node cannot be held twice.`,
        fix: "Move the connector to other faces, or take the support or the other connector off that face.",
        items: [item.id],
        faces: [clash.h.face],
      })
    }
    for (const h of held)
      claimed.set(h.face, [
        ...(claimed.get(h.face) ?? []),
        { ...h, by: `${itemLabel(item)} holds it` },
      ])
  }
  return problems
}

/**
 * A bolt without preload across faces in contact (assemblies spec 09): it carries nothing until
 * they part, so the joint's clamp, separation and slip are not what the run shows. Loadpath never
 * guesses a preload; an agent asks for one.
 */
const unclampedContact = (
  item: ConnectorItem,
  plan: ConnectorPlan,
  geometry: LoadedGeometry,
  study: Study,
): Problem | null => {
  if (plan.kind !== "bolt" || item.command.kind !== "bolt" || item.command.preload !== undefined)
    return null
  const contact = connectionsOf(study, geometry).find(
    (c) =>
      c.kind !== null &&
      CONTACT_STUDY[c.kind].oneSided &&
      plan.stacks.some((s) =>
        s.bodies.some(
          (b, k) =>
            k + 1 < s.bodies.length &&
            c.interface.bodies.includes(b) &&
            c.interface.bodies.includes(s.bodies[k + 1] ?? b),
        ),
      ),
  )
  if (contact === undefined) return null
  return {
    code: "PreloadNotGiven",
    severity: "warning",
    message: `${itemLabel(item)} clamps ${contact.between[0]} and ${contact.between[1]}, which are in contact, but has no preload: it carries nothing until they part, so the clamp force, separation and slip of the joint are not judged.`,
    fix: "Give the bolt's preload as a force (item.update with preload, e.g. \"16 kN\") from the person's specification. Loadpath never guesses one; ask for it.",
    items: [item.id],
  }
}
