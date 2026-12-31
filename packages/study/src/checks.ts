import {
  type BodyId,
  type FaceId,
  type FaceInfo,
  type ItemId,
  type Problem,
  type Range,
  type SlipQuantity,
  type SuggestedFix,
  type Vec3,
  MATERIAL_IDS,
  STANDARD_GRAVITY,
  add,
  commandText,
  formatNumber,
  formatPoint,
  formatQuantity,
  patchArea,
  formatVector,
  largerFaceSameWay,
  scale,
  slipFactor,
  slipReading,
  slipSentence,
  typedWords,
  missingWords,
  prerequisiteFix,
  supplyingCommand,
} from "@loadpath/contracts"
import { listWords } from "@loadpath/text"
import { Result } from "effect"
import { analysisProblems, requiresItems } from "./analysis-kinds"
import { thermalChecks } from "./thermal-checks"
import { type LoadedGeometry, featureByName } from "./features"
import { type FreeMotion, type HeldFace, freeMotions } from "./kinematics"
import { itemRefusal } from "./kinds/available"
import { LOAD_STUDY, loadFits } from "./kinds/loads"
import { SUPPORT_STUDY, supportFits } from "./kinds/supports"
import { type Item, type Study, type Target, itemsOf, loadedGeometry, targetFaces } from "./model"
import { itemLabel } from "./describe"
import { rematchChecks } from "./rematch-checks"
import { loadDirection, referenceFaces } from "./direction"
import type { ShapeError } from "./support-geometry"
import { patchTargetError, patchesOverlap, placedPatchOf } from "./patch"
import { suggestTargets } from "./suggest"
import { loadIntoSupportChecks } from "./load-into-support"
import { materialChecks, plasticChecks } from "./material-checks"
import { analysisMaterialProblems } from "./fatigue/material"
import { bodyWords } from "./body-words"
import { bodyMaterialChecks, interfaceLoadChecks, studyMaterials } from "./bodies"
import { type Connection, connectionChecks, connectionsOf, joinedBodies } from "./connections"
import { connectorStudyOf } from "./kinds/connectors"
import { connectorChecks, connectorJoins } from "./kinds/connectors/items"
import { partSizeChecks } from "./part-size-checks"

/** What the app's Fixtures or External Loads Advisor suggests for this study, by selector. */
const advised = (study: Study, kind: "support" | "load"): readonly string[] =>
  study.geometry.status !== "loaded"
    ? []
    : suggestTargets(kind, {
        features: study.geometry.geometry.features,
        selections: study.selections.map((s) => ({
          name: s.name,
          members: s.target.members.map((m) => ({ faces: m.faces.map((f) => f.id) })),
        })),
        supported: active(itemsOf(study, "support")).flatMap((i) =>
          i.target === null ? [] : targetFaces(i.target),
        ),
      })

/** The advisor's targets, carried on the problem they answer. */
const withAdvice = (targets: readonly string[]) =>
  targets.length === 0 ? {} : { suggestTargets: [...targets] }

/** Pressures above this are almost certainly a unit slip (no engineering material survives 1 GPa). */
const MAX_PLAUSIBLE_PRESSURE_MPA = 1000
/** A load whose average stress over its faces exceeds this multiple of yield is probably a unit slip. */
const MAX_STRESS_TO_YIELD = 100
/** 100 g. */
const MAX_PLAUSIBLE_ACCELERATION = 100 * STANDARD_GRAVITY
/** 0.01 g: "9.81 mm/s^2" for standard gravity is a thousandth of it. */
const MIN_PLAUSIBLE_ACCELERATION = 0.01 * STANDARD_GRAVITY
/** Without a yield: an average stress over E / 100, a membrane strain over 1 %, is a slip. */
const MAX_MEMBRANE_STRAIN = 0.01

const active = <I extends Item>(items: readonly I[]): readonly I[] =>
  items.filter((i) => !i.suppressed)

/** To the micron, as an example command reads best. */
const toMicron = (mm: number): number => Math.round(mm * 1000) / 1000

/** Where an example load pressing down goes: face.top, or the larger face that points up too. */
const downwardTarget = (study: Study) => {
  const geometry = loadedGeometry(study)
  const top = geometry === null ? undefined : featureByName(geometry, "face.top")
  const larger =
    geometry === null || top === undefined ? null : largerFaceSameWay(geometry.index, top.faces)
  if (larger === null) return "face.top"
  const [x, y, z] = larger.centroid
  const near = [toMicron(x), toMicron(y), toMicron(z)] as const
  return { query: { kind: "plane" as const, normal: "+Z" as const, near, count: 1 } }
}

const QUERY_FIX = `Run ${commandText({ cmd: "geometry.query" })} to see current names.`

const axisName = (v: Vec3): string => {
  const labels = ["X", "Y", "Z"] as const
  const i = [0, 1, 2].reduce((b, k) => (Math.abs(v[k] ?? 0) > Math.abs(v[b] ?? 0) ? k : b), 0)
  const pure = Math.abs(v[i] ?? 0) > 0.999
  return pure ? (labels[i] ?? "X") : formatVector(v)
}

const principal = (v: Vec3): "X" | "Y" | "Z" | null => {
  const name = axisName(v)
  return name === "X" || name === "Y" || name === "Z" ? name : null
}

/** The motion as data, for a client to phrase (Problem.motions). */
const motionData = (m: FreeMotion) =>
  m.kind === "translation"
    ? { kind: "slide" as const, axis: principal(m.direction), vector: m.direction }
    : { kind: "turn" as const, axis: principal(m.axis), vector: m.axis, through: m.through }

const describeMotion = (m: FreeMotion): string =>
  m.kind === "translation"
    ? `slide along ${axisName(m.direction)}`
    : `rotate about an axis along ${axisName(m.axis)} through ${formatPoint(m.through)}`

/**
 * Faces grouped into the parts that hold together in the solve: faces of one body, adjacent faces,
 * and the faces of bodies a bonded connection joins (where they touch, or tied across a gap).
 */
const components = (
  geometry: LoadedGeometry,
  connections: readonly Connection[],
  connectors: readonly (readonly BodyId[])[],
  /** Also join bodies through a contact pair: it holds them in the solve when it presses. */
  throughContact = false,
): readonly (readonly FaceInfo[])[] => {
  const ids = geometry.index.faces.map((f) => f.id)
  const parent = new Map<FaceId, FaceId>(ids.map((id) => [id, id]))
  const find = (id: FaceId): FaceId => {
    let root = id
    for (let next = parent.get(root); next !== undefined && next !== root; next = parent.get(root))
      root = next
    return root
  }
  const join = (a: FaceId, b: FaceId) => {
    if (parent.has(a) && parent.has(b)) parent.set(find(a), find(b))
  }
  for (const face of geometry.index.faces) for (const other of face.adjacent) join(face.id, other)
  for (const body of geometry.index.bodies) {
    const [first, ...rest] = body.faces
    if (first !== undefined) for (const other of rest) join(first, other)
  }
  const firstFace = new Map(geometry.index.bodies.map((b) => [b.id, b.faces[0]]))
  for (const [body, others] of joinedBodies(connections, throughContact)) {
    const a = firstFace.get(body)
    for (const other of others) {
      const b = firstFace.get(other)
      if (a !== undefined && b !== undefined) join(a, b)
    }
  }
  // A bolt, a rigid link or a spring joins the bodies it reaches.
  for (const bodies of connectors) {
    const [a, ...rest] = bodies.map((b) => firstFace.get(b))
    for (const b of rest) if (a !== undefined && b !== undefined) join(a, b)
  }
  const groups = new Map<FaceId, FaceInfo[]>()
  for (const face of geometry.index.faces) {
    const root = find(face.id)
    groups.set(root, [...(groups.get(root) ?? []), face])
  }
  return [...groups.values()]
}

const capitalFirst = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`

/** A connection nobody confirmed between these faces' bodies and another part: the missing edge. */
const missingConnection = (
  faces: readonly FaceInfo[],
  connections: readonly Connection[],
): Connection | undefined => {
  const ids = new Set(faces.map((f) => f.id))
  const inside = (side: readonly FaceId[]) => side.some((f) => ids.has(f))
  return connections.find(
    (c) =>
      c.status === "unconfirmed" &&
      c.proposal !== null &&
      inside(c.interface.faces[0]) !== inside(c.interface.faces[1]),
  )
}

/** Words for a group of joined faces: "the part", or the bodies it is ("the bracket"). */
const bodyLabel = (faces: readonly FaceInfo[], geometry: LoadedGeometry): string => {
  const bodies = geometry.index.bodies.filter((b) => faces.some((f) => b.faces.includes(f.id)))
  if (bodies.length === 0 || bodies.length === geometry.index.bodies.length) return "the part"
  return listWords(bodies.map((b) => bodyWords(geometry, b.id)))
}

const centroidOf = (faces: readonly FaceInfo[]): Vec3 => {
  const area = faces.reduce((s, f) => s + f.area, 0)
  return area > 0
    ? scale(
        faces.reduce<Vec3>((acc, f) => add(acc, scale(f.centroid, f.area)), [0, 0, 0]),
        1 / area,
      )
    : (faces[0]?.centroid ?? [0, 0, 0])
}

const supportChecks = (study: Study, geometry: LoadedGeometry): readonly Problem[] => {
  const supports = active(itemsOf(study, "support")).filter((s) => s.target.status !== "lost")
  if (supports.length === 0) return []
  const touched = new Set(supports.flatMap((s) => targetFaces(s.target)))
  const misfit = new Set<FaceId>()
  const heldBy = new Map<FaceId, readonly { held: HeldFace; id: ItemId }[]>()
  for (const s of supports) {
    const shaped = supportFits(s.command.kind, s.target, geometry)
    if (Result.isFailure(shaped)) {
      for (const id of targetFaces(s.target)) misfit.add(id)
      continue
    }
    for (const held of shaped.success) {
      heldBy.set(held.face.id, [...(heldBy.get(held.face.id) ?? []), { held, id: s.id }])
    }
  }
  const connections = connectionsOf(study, geometry)
  const joins = connectorJoins(study, geometry)
  // A part that only a contact pair holds: the solve adds weak springs, and refuses the result if
  // they carry the load (spec 05 §6); said before the run so nobody is surprised by it.
  const unheld = components(geometry, connections, joins).flatMap((faces): Problem[] =>
    faces.some((face) => touched.has(face.id)) ||
    !components(geometry, connections, joins, true).some(
      (group) => group.some((f) => f.id === faces[0]?.id) && group.some((f) => touched.has(f.id)),
    )
      ? []
      : [
          {
            code: "ContactUnheldBody",
            severity: "warning",
            message: `${capitalFirst(bodyLabel(faces, geometry))} is held only by contact: if the contact does not hold it (it slides off or lifts away), the run is refused rather than solved with something else holding it.`,
            fix: "Add a support that holds it, or give the contact's friction coefficient if the surfaces grip.",
            faces: faces.map((f) => f.id),
          },
        ],
  )
  return [
    ...unheld,
    ...components(geometry, connections, joins, true).flatMap((faces): Problem[] => {
      const label = bodyLabel(faces, geometry)
      const [first] = faces
      if (first !== undefined && !faces.some((face) => touched.has(face.id))) {
        const support: SuggestedFix = {
          cmd: "support.add",
          kind: "fixed",
          target: { faces: [first.id] },
        }
        const missing = missingConnection(faces, connections)
        const proposal = missing?.proposal ?? null
        return [
          {
            code: "FreeBody",
            severity: "error",
            message: `${label.charAt(0).toUpperCase()}${label.slice(1)} (${faces.length} faces) is not connected to any support, so nothing stops it from flying away.`,
            fix:
              missing === undefined || proposal === null
                ? `Add a support on one of its faces (e.g. ${commandText(support)}). Bodies that touch are bonded where they touch; this one touches no supported body.`
                : `Confirm how ${missing.between[0]} meets ${missing.between[1]} (${commandText(proposal)}), or add a support on one of its faces (e.g. ${commandText(support)}).`,
            faces: faces.map((f) => f.id),
            command: proposal ?? support,
          },
        ]
      }
      // A support on faces it does not fit has its own error; its motions would mislead.
      if (faces.some((face) => misfit.has(face.id))) return []
      const held = faces.flatMap((face) => heldBy.get(face.id) ?? [])
      const motions = freeMotions(
        held.map((h) => h.held),
        centroidOf(faces),
        geometry.diagonal,
      )
      if (motions.length === 0) return []
      const ids = [...new Set(held.map((h) => h.id))]
      return [
        {
          code: "UnderConstrained",
          severity: "error",
          message: `The supports on ${label} leave ${motions.length} rigid-body motion${motions.length === 1 ? "" : "s"} free: it can ${motions.map(describeMotion).join(" and ")}. The solve would fail or give meaningless numbers.`,
          fix: 'Add or change a support to stop that motion: make one support "fixed", add a sliding support on a face normal to the free direction, or pin a second, non-coaxial hole.',
          items: ids,
          motions: motions.map(motionData),
        },
      ]
    }),
  ]
}

const shapeProblem = (id: ItemId, target: Target, e: ShapeError): Problem => ({
  code: e._tag,
  severity: "error",
  message: `${id}: ${e.message}`,
  fix: `${e.fix} Change its target with item.update, or remove it with ${commandText({ cmd: "item.remove", id })}. ${QUERY_FIX}`,
  items: [id],
  faces: targetFaces(target),
})

/** Supports and bearing loads on faces they do not fit, e.g. after a re-import changed them. */
const shapeChecks = (study: Study, geometry: LoadedGeometry): readonly Problem[] => [
  ...active(itemsOf(study, "support")).flatMap((s) =>
    s.target.status === "lost"
      ? []
      : Result.match(supportFits(s.command.kind, s.target, geometry), {
          onSuccess: () => [],
          onFailure: (e) => [shapeProblem(s.id, s.target, e)],
        }),
  ),
  ...active(itemsOf(study, "load")).flatMap((l): Problem[] => {
    if (l.target === null || l.target.status === "lost") return []
    // A direction whose faces wait for confirmation or are lost is the re-match check's.
    if ("reference" in l && l.reference !== undefined && l.reference.status !== "ok") return []
    const direction = loadDirection(l, geometry)
    if (direction === null) return []
    if (Result.isFailure(direction))
      return [
        {
          ...shapeProblem(l.id, l.target, direction.failure),
          faces: [...referenceFaces(l)],
        },
      ]
    return Result.match(loadFits(l.command.kind, l.target, direction.success.direction, geometry), {
      onSuccess: () => [],
      onFailure: (e) => [shapeProblem(l.id, l.target, e)],
    })
  }),
]

/** Patches that do not fit on their face (one may stop fitting when the part is re-imported). */
const patchChecks = (study: Study, geometry: LoadedGeometry): readonly Problem[] =>
  active(study.items).flatMap((item): Problem[] => {
    if (item.target === null) return []
    const error = patchTargetError(item.target, geometry)
    return error === null
      ? []
      : [
          {
            code: error._tag === "PatchOffFace" ? "PatchOffFace" : "PatchNeedsFlatFace",
            severity: "error",
            message: `${itemLabel(item)}: ${error.message}`,
            fix: `${error.fix} Change its target with item.update, or remove it with ${commandText({ cmd: "item.remove", id: item.id })}.`,
            items: [item.id],
            faces: targetFaces(item.target),
          },
        ]
  })

const areaOf = (faces: readonly FaceId[], geometry: LoadedGeometry): number =>
  faces.reduce((sum, id) => sum + (geometry.faces.get(id)?.area ?? 0), 0)

/**
 * The unit slips that bring a load's value to where `fits` holds: the sentence naming them, and
 * the item.update that makes the one fix when exactly one fits.
 */
const loadSlip = (
  id: ItemId,
  value: { readonly text: string; readonly value: number },
  quantity: SlipQuantity,
  fits: Range | ((corrected: number) => boolean),
): LoadSlip => {
  const fit = slipFactor(value.value, fits, quantity)
  const sentence = slipSentence(value.text, value.value, quantity, fit)
  if (fit.kind !== "one") return { sentence }
  const meant = slipReading(value.text, value.value, quantity, fit.slip)
  return {
    sentence,
    command: { cmd: "item.update", id, patch: { value: meant.text } },
    corrected: meant.value,
  }
}

interface LoadSlip {
  /** "10,000 kN looks like 10,000 N (10 kN).", or "" when no slip explains the value. */
  readonly sentence: string
  readonly command?: SuggestedFix
  /** The value after the one slip, internal units. */
  readonly corrected?: number
}

const magnitudeProblem = (
  id: ItemId,
  message: string,
  slip: LoadSlip,
  check: string,
  faces?: readonly FaceId[],
): Problem => ({
  code: "SuspiciousMagnitude",
  severity: "warning",
  message:
    slip.sentence === ""
      ? `${message} This is probably a unit mistake.`
      : `${message} ${slip.sentence}`,
  fix:
    slip.command === undefined
      ? `Check the unit (${check}) and change it with item.update.`
      : `If that was meant, change it with ${commandText(slip.command)}.`,
  items: [id],
  ...(faces === undefined ? {} : { faces: [...faces] }),
  ...(slip.command === undefined ? {} : { command: slip.command }),
})

/** Gravity and other accelerations: between 0.01 g and 100 g, or probably a unit slip (L4, L5). */
const accelerationCheck = (
  id: ItemId,
  value: { readonly text: string; readonly value: number },
): readonly Problem[] => {
  const a = value.value
  if (a >= MIN_PLAUSIBLE_ACCELERATION && a <= MAX_PLAUSIBLE_ACCELERATION) return []
  const slip = loadSlip(id, value, "acceleration", {
    min: MIN_PLAUSIBLE_ACCELERATION,
    max: MAX_PLAUSIBLE_ACCELERATION,
  })
  const g = formatNumber(a / STANDARD_GRAVITY, 3)
  const problem = magnitudeProblem(
    id,
    a > MAX_PLAUSIBLE_ACCELERATION
      ? `${id} applies ${typedWords(value.text)} of acceleration (${g} g), more than 100 g.`
      : `${id} applies ${typedWords(value.text)} of acceleration, ${g} g: under a hundredth of standard gravity.`,
    slip,
    "mm/s² vs m/s²",
  )
  if (slip.command !== undefined) return [problem]
  // No one slip explains it: standard gravity is the fix to offer.
  const command: SuggestedFix = { cmd: "item.update", id, patch: { value: "9.81 m/s^2" } }
  return [
    {
      ...problem,
      fix: `Check the unit: standard gravity is "9.81 m/s^2" or "1 g". Change it with ${commandText(command)}.`,
      command,
    },
  ]
}

const magnitudeChecks = (study: Study, geometry: LoadedGeometry): readonly Problem[] => {
  // The weakest and most flexible of the study's materials: a slip is a slip on any body.
  const materials = studyMaterials(study).map((m) => m.properties)
  const yields = materials.flatMap((m) => (m.yield === null ? [] : [m.yield]))
  const yieldStress = yields.length === 0 ? null : Math.min(...yields)
  const modulus = materials.length === 0 ? null : Math.min(...materials.map((m) => m.E))
  return active(itemsOf(study, "load")).flatMap((load): readonly Problem[] => {
    const c = load.command
    const magnitude = LOAD_STUDY[c.kind].magnitude
    if (magnitude === "acceleration") return accelerationCheck(load.id, c.value)
    if (load.target === null) return []
    const faces = targetFaces(load.target)
    if (magnitude === "pressure") {
      if (!(Math.abs(c.value.value) > MAX_PLAUSIBLE_PRESSURE_MPA)) return []
      const slip = loadSlip(
        load.id,
        c.value,
        "stress",
        (p) => Math.abs(p) <= MAX_PLAUSIBLE_PRESSURE_MPA,
      )
      return [
        magnitudeProblem(
          load.id,
          `${load.id} applies a pressure of ${typedWords(c.value.text)} (${formatQuantity(c.value.value, "pressure")}), more than any common engineering material can carry.`,
          slip,
          "kPa vs MPa, psi vs ksi",
          faces,
        ),
      ]
    }
    if (magnitude !== "force") return []
    const placed = placedPatchOf(load.target, geometry)
    const area = placed === null ? areaOf(faces, geometry) : patchArea(placed.shape)
    if (!(area > 0)) return []
    // The average stress over the loaded area against yield (L2) or, without one, against a
    // membrane strain of 1 %, E / 100 (L3). The average is a lower bound on the peak.
    const limit =
      yieldStress !== null
        ? { stress: MAX_STRESS_TO_YIELD * yieldStress, of: yieldStress, words: "yield" }
        : modulus !== null
          ? { stress: modulus * MAX_MEMBRANE_STRAIN, of: modulus, words: "E" }
          : null
    if (limit === null) return []
    const stress = c.value.value / area
    if (!(stress > limit.stress)) return []
    const slip = loadSlip(load.id, c.value, "force", (f) => f / area <= limit.stress)
    const meant =
      slip.corrected === undefined
        ? ""
        : ` That would average ${formatNumber(slip.corrected / area / limit.of, 2)} × ${limit.words}.`
    const over =
      limit.words === "yield"
        ? `over ${MAX_STRESS_TO_YIELD}× the material's yield of ${formatQuantity(limit.of, "pressure")}`
        : `a strain of over ${formatNumber(MAX_MEMBRANE_STRAIN * 100)} % at the material's E of ${formatQuantity(limit.of, "pressure")}, with no yield strength to compare`
    return [
      magnitudeProblem(
        load.id,
        `${load.id} puts ${typedWords(c.value.text)} on ${formatQuantity(area, "area")}, an average of ${formatQuantity(stress, "pressure")}: ${over}.`,
        { ...slip, sentence: `${slip.sentence}${meant}` },
        "N vs kN, kg vs t",
        faces,
      ),
    ]
  })
}

/** Two patches on the same face that do not overlap share no surface, though they share a face. */
const apart = (a: Target, b: Target, geometry: LoadedGeometry | null): boolean => {
  if (geometry === null) return false
  const pa = placedPatchOf(a, geometry)
  const pb = placedPatchOf(b, geometry)
  return pa !== null && pb !== null && !patchesOverlap(pa, pb)
}

const loadOnSupportChecks = (study: Study): readonly Problem[] => {
  const geometry = loadedGeometry(study)
  const held = active(itemsOf(study, "support")).filter(
    (s) => SUPPORT_STUDY[s.command.kind].takesLoad,
  )
  return active(itemsOf(study, "load")).flatMap((load): Problem[] => {
    if (load.target === null || !LOAD_STUDY[load.command.kind].onFaces) return []
    const loadFaces = targetFaces(load.target)
    return held.flatMap((support): Problem[] => {
      const shared = targetFaces(support.target).filter((id) => loadFaces.includes(id))
      return shared.length === 0 || apart(load.target, support.target, geometry)
        ? []
        : [
            {
              code: "LoadOnSupportedFace",
              severity: "warning",
              message: `${load.id} acts on face${shared.length === 1 ? "" : "s"} ${shared.join(", ")} that ${support.id} holds ${support.command.kind}; that load goes straight into the support and stresses nothing.`,
              fix: `Move the load or the support to different faces with item.update (${QUERY_FIX.replace("Run", "run")}).`,
              items: [load.id, support.id],
              faces: shared,
            },
          ]
    })
  })
}

/**
 * Pre-solve checks. `study.run` must refuse while any problem has severity "error".
 * Problems come in a fixed order: setup completeness first, then geometry-dependent checks.
 */
/**
 * Items of a kind this build cannot apply (from a study written by a newer build): an error, so
 * study.run refuses them as it refuses an analysis type it cannot solve.
 */
const kindChecks = (study: Study): readonly Problem[] =>
  study.items.flatMap((item): Problem[] => {
    const refused = itemRefusal(item)
    return refused === null
      ? []
      : [
          {
            code: "KindNotAvailable",
            severity: "error",
            message: `${itemLabel(item)}: ${refused.message}`,
            fix: `${refused.fix} Or remove it with ${commandText({ cmd: "item.remove", id: item.id })}.`,
            items: [item.id],
          },
        ]
  })

const IMPLAUSIBLE_INPUTS: ReadonlySet<Problem["code"]> = new Set([
  "SuspiciousMagnitude",
  "SuspiciousMaterial",
  "SuspiciousPartSize",
])

/** The implausible-input warnings among `problems` (spec 51), in words, for the report. */
export const implausibleInputs = (problems: readonly Problem[]): readonly string[] =>
  problems
    .filter((p) => p.severity === "warning" && IMPLAUSIBLE_INPUTS.has(p.code))
    .map((p) => p.message)

export const checkStudy = (study: Study): readonly Problem[] => {
  const problems: Problem[] = [...analysisProblems(study.analysis), ...kindChecks(study)]
  if (study.geometry.status === "detached") {
    const command: SuggestedFix = { cmd: "geometry.import", path: study.geometry.source.path }
    problems.push({
      code: "NoGeometry",
      severity: "error",
      message: `The study's geometry (${study.geometry.source.path}) is not loaded.`,
      fix: `Re-import it: ${commandText(command)}.`,
      command,
    })
  } else if (study.geometry.status === "none") {
    problems.push({
      code: "NoGeometry",
      severity: "error",
      message: `${missingWords("part")}.`,
      fix: prerequisiteFix("part"),
    })
  }
  if (studyMaterials(study).length === 0) {
    problems.push({
      code: "NoMaterial",
      severity: "error",
      message: `${missingWords("material")}, so stiffness and strength are unknown.`,
      fix: `${prerequisiteFix("material")} Library: ${MATERIAL_IDS.join(", ")}; or give custom values.`,
    })
  } else {
    for (const x of bodyMaterialChecks(study)) problems.push(x)
    for (const x of analysisMaterialProblems(study.analysis, studyMaterials(study)))
      problems.push(x)
  }
  for (const x of connectionChecks(study)) problems.push(x)
  for (const x of connectorChecks(study)) problems.push(x)
  for (const x of partSizeChecks(study)) problems.push(x)
  for (const x of materialChecks(study)) problems.push(x)
  for (const x of plasticChecks(study)) problems.push(x)
  for (const x of thermalChecks(study)) problems.push(x)
  if (requiresItems(study.analysis, "support") && active(itemsOf(study, "support")).length === 0) {
    const targets = advised(study, "support")
    problems.push({
      code: "NoSupports",
      severity: "error",
      message: `${missingWords("support")}: nothing holds the part, so it would move freely instead of deforming.`,
      fix: `Add one with ${supplyingCommand("support")} where the part is mounted, e.g. ${commandText({ cmd: "support.add", kind: "fixed", target: targets[0] ?? { query: { kind: "hole" } } })}${targets.length === 0 ? "" : ` (bolt holes are usually fixed; suggested: ${targets.join(", ")})`}.`,
      ...withAdvice(targets),
    })
  }
  // A preloaded bolt loads the part too: the joint is the analysis (assemblies spec 09).
  const preloaded = active(itemsOf(study, "connector")).some((c) =>
    connectorStudyOf(c.command).loadsPart(c.command),
  )
  if (
    requiresItems(study.analysis, "load") &&
    active(itemsOf(study, "load")).length === 0 &&
    !preloaded
  ) {
    const targets = advised(study, "load")
    problems.push({
      code: "NoLoads",
      severity: "error",
      message: `${missingWords("load")}, so there is nothing to analyse.`,
      fix: `Add one with ${supplyingCommand("load")}, e.g. ${commandText({ cmd: "load.add", kind: "force", target: targets[0] ?? downwardTarget(study), value: "500 N", direction: "-Z" })}${targets.length === 0 ? "" : ` (a load usually goes on the hole farthest from the supports; suggested: ${targets.join(", ")})`}.`,
      ...withAdvice(targets),
    })
  }
  for (const x of rematchChecks(study)) problems.push(x)
  if (study.geometry.status === "loaded") {
    const geometry = study.geometry.geometry
    for (const checks of [
      patchChecks(study, geometry),
      shapeChecks(study, geometry),
      // A study that may leave the part free (a frequency study) counts its free motions instead.
      requiresItems(study.analysis, "support") ? supportChecks(study, geometry) : [],
      magnitudeChecks(study, geometry),
      loadIntoSupportChecks(study, geometry),
    ])
      for (const x of checks) problems.push(x)
  }
  for (const x of loadOnSupportChecks(study)) problems.push(x)
  for (const x of interfaceLoadChecks(study)) problems.push(x)
  return problems
}

export const hasErrors = (problems: readonly Problem[]): boolean =>
  problems.some((p) => p.severity === "error")
