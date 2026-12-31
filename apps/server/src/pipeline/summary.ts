import {
  type ConnectorRow,
  convert,
  formatCount,
  formatDataNumber,
  formatFactor,
  formatGrowth,
  formatNumber,
  formatPercent,
  type GoverningPoint,
  type InterfaceResult,
  type ItemId,
  type Nonlinear,
  type ResultSummary,
  type RunInfo,
  type StaticSummary,
  sub,
  type SuggestedFix,
  type Vec3,
  type Motion,
  smallMotion,
} from "@loadpath/contracts"
import { type MeshQuality, type VolumeMesh, surfaceFixSentence } from "@loadpath/mesher-gmsh"
import { type SolveResult, resultBalance } from "@loadpath/solver-calculix"
import {
  type StaticCriteria,
  type TiedPair,
  QUALITY_REFUSAL,
  refusedVerdict,
  concluded,
  gluedNotes,
  loadIntoSupportNotes,
  bodyWords,
  edgeName,
  facesPlace,
  findItem,
  verdictDetail,
  verdictNotes,
  responseNotes,
  verdictOf,
  safetyFactorOf,
  strainText,
} from "@loadpath/study"
import type { Extreme, Extremes } from "./extremes.ts"
import { bodiesAtNode, nearestNode, regionAt } from "./regions.ts"
import type { ReadyStudy } from "./request.ts"
import { belowTargetShare } from "./below-target.ts"
import { tieNotes, tiesCheck } from "./ties.ts"
import { bondStresses, withBondStress } from "./bond-stress.ts"
import type { ContactOutcome } from "./contact-checks.ts"
import {
  type ContactInterface,
  type FreeOverlap,
  type FreePair,
  freeOverlaps,
} from "./interfaces.ts"
import { bondedInterfaces, judgePreload } from "./connectors/preload.ts"
import {
  type ConnectorSource,
  connectorNotes,
  connectorRows,
  connectorsCheck,
  spiderNodes,
} from "./connectors/connectors.ts"
import { bodyBalanceCheck } from "./body-balance.ts"
import type { MeshMaterials } from "./body-materials.ts"
import type { BodyPeak } from "./body-stress.ts"
import { bodyRows, governingRow, summaryBodies } from "./body-summary.ts"
import { materialOfElement } from "./body-materials.ts"
import {
  type IncrementCheckRun,
  judgeNonlinear,
  nodeMaterials,
  rotationCheck,
} from "./nonlinear.ts"
import {
  GROWTH_LIMIT,
  type HotSpot,
  type SingularAssessment,
  type SpotAssessment,
  type SpotCause,
  distinctSingular,
  isRigidHold,
  singularEdge,
  trustedNamingTolerance,
} from "./singularity.ts"

/*
 * Turns a solved model into a ResultSummary: quality checks, trusted peaks, verdict. Every
 * number leaves with the checks that qualify it (principles 1 and 2).
 */

type Check = ResultSummary["quality"]["checks"][number]
type Status = ResultSummary["status"]

const UNITS = { length: "mm", force: "N", stress: "MPa" } as const
const ORIGIN: Vec3 = [0, 0, 0]

const EQUILIBRIUM_PASS = 1e-3
const EQUILIBRIUM_WARN = 1e-2
/** Mesh check: amber when more than this fraction of elements has SICN below 0.2. */
const POOR_ELEMENT_LIMIT = 0.01

const vecAdd = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const norm = (v: Vec3): number => Math.hypot(v[0], v[1], v[2])

/** Force and moment balance of a solution on a mesh with these nodes (xyz). */
export const equilibriumCheck = (
  result: Pick<SolveResult, "nodalLoads" | "nodalReactions">,
  nodes: Float64Array,
): Check => {
  const residual = resultBalance(nodes, result)
  const error = Math.max(residual.force, residual.moment)
  const status = error <= EQUILIBRIUM_PASS ? "pass" : error <= EQUILIBRIUM_WARN ? "warn" : "fail"
  const message =
    status === "pass"
      ? `Reactions balance the applied loads within ${formatPercent(error * 100)} (limit 0.1%).`
      : `Reactions and applied loads differ by ${formatPercent(residual.force * 100)} in force and ${formatPercent(residual.moment * 100)} in moment (limit 0.1%): the solution is not in equilibrium, so its stresses cannot be trusted.`
  return { id: "equilibrium", status, message, value: error * 100 }
}

export const meshCheck = (quality: MeshQuality): Check => {
  const check = meshQualityCheck(quality)
  return quality.surfaceFixes.length === 0
    ? check
    : {
        ...check,
        message: [check.message, ...quality.surfaceFixes.map(surfaceFixSentence)].join(" "),
      }
}

const meshQualityCheck = (quality: MeshQuality): Check => {
  if (quality.minSICN <= 0) {
    return {
      id: "mesh",
      status: "fail",
      message: `The mesh has inverted elements (minimum quality ${formatNumber(quality.minSICN, 3)}), so results are meaningless.`,
      value: quality.fractionBelow02 * 100,
    }
  }
  const poor = quality.fractionBelow02
  return poor > POOR_ELEMENT_LIMIT
    ? {
        id: "mesh",
        status: "warn",
        message: `${formatPercent(poor * 100)} of elements are poorly shaped (quality below 0.2; limit 1%). Stresses near them are less reliable; try a finer mesh or refine thin features.`,
        value: poor * 100,
      }
    : {
        id: "mesh",
        status: "pass",
        message: `${formatCount(quality.elements)} elements, ${formatPercent(poor * 100)} poorly shaped (limit 1%), minimum quality ${formatNumber(quality.minSICN, 2)}.`,
        value: poor * 100,
      }
}

/** A CalculiX warning line in words: "*WARNING in gen3dforc: applied moment…" → "applied moment…". */
const warningWords = (line: string): string =>
  line
    .replace(/^\*WARNING\s*(in\s+[\w.]+)?\s*:?\s*/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.;:,]$/, "")

/**
 * Warnings CalculiX printed in a run it otherwise finished. Any warning keeps the numbers from
 * reading as plainly trusted: the check warns ("trusted with caveats") and names each one.
 */
export const solverCheck = (warnings: readonly string[]): Check => {
  const words = [...new Set(warnings.map(warningWords).filter((w) => w !== ""))]
  return words.length === 0
    ? { id: "solver", status: "pass", message: "CalculiX finished without warnings." }
    : {
        id: "solver",
        status: "warn",
        message: `Trusted with caveats: CalculiX warned that ${words.join("; and that ")}.`,
        value: words.length,
      }
}

/**
 * Body balance with the free pairs that moved into each other said in its message (spec 04 §7):
 * a warning, not a failure, because free is what was asked for; its fix sets the pair to contact.
 */
const withOverlap = (
  balanced: Check | null,
  overlaps: readonly FreeOverlap[],
  region: (p: Vec3) => string,
): Check | null => {
  const [deepest] = overlaps.toSorted((a, b) => b.fraction - a.fraction)
  if (deepest === undefined) return balanced
  const said = overlaps
    .map(
      (o) =>
        `${o.pair.between[1]} moves into ${o.pair.between[0]} by ${formatNumber(o.depth, 3)} mm at ${region(o.at)} (${formatPercent(o.fraction * 100)} of an element)`,
    )
    .join("; ")
  const message = `${said}: they would touch there, so contact would carry load the free pair does not. Set them to contact for an answer that does.`
  const fix: SuggestedFix = {
    cmd: "contact.set",
    kind: "contact",
    between: [deepest.pair.handles[0], deepest.pair.handles[1]],
  }
  if (balanced === null)
    return { id: "bodyBalance", status: "warn", message, value: deepest.fraction * 100, fix }
  return {
    ...balanced,
    status: balanced.status === "fail" ? "fail" : "warn",
    message: `${balanced.message} ${message}`,
    fix,
  }
}

/** A run refused because a bond across a gap left part of its face unconnected. */
const TIE_REFUSAL = "No result: part of a bonded joint is not connected."

const rigidBodyPass: Check = {
  id: "rigidBody",
  status: "pass",
  message: "The supports hold the part: no free rigid-body motion.",
}

export interface Solved {
  readonly mesh: VolumeMesh
  readonly quality: MeshQuality
  readonly globalSize: number
  readonly result: SolveResult
  readonly reactionOwners: readonly ItemId[]
  /** Each element's material. */
  readonly materials: MeshMaterials
  /** Per solver tie, in order, the bonded pair it ties. */
  readonly ties: readonly TiedPair[]
  /** Free pairs unzipped for the solve, to measure how far they moved into each other. */
  readonly free: readonly FreePair[]
  /** The judged contact pairs; null when the study has none. Only `judgeContact` makes one. */
  readonly contact: ContactOutcome | null
  /** The contact slope multiplier it was solved with: 1, or 10 after the stiffened re-solve. */
  readonly penaltyScale: number
  /** Per solver connector, in order, the item and row it reads back as. */
  readonly connectors: readonly ConnectorSource[]
  /** Per solver contact pair, in order, the connection it came from. */
  readonly contactPairs: readonly ContactInterface[]
  /** The tools that meshed and solved this model, against the last run's. */
  readonly run: RunInfo
  /** The curvature floor the mesh was made with (mesher-gmsh). */
  readonly curvatureFloor: number
}

/** The first mesh's trusted peak, singular features excluded the same way as the final one's. */
export interface PeakBefore {
  /** MPa */
  readonly vonMises: number
  readonly at: Vec3
  /** Whether the refined mesh is finer there, so the two meshes compare the reported number. */
  readonly refined: boolean
}

export interface SummaryInput {
  readonly ready: ReadyStudy
  /** The static study's criteria the verdict judges by. */
  readonly criteria: StaticCriteria
  /** The model the numbers come from (the refined one when the singularity check ran). */
  readonly solved: Solved
  readonly assessments: readonly SpotAssessment[]
  /** Hot spots the singularity check left out to keep the re-solve within its node budget. */
  readonly unchecked: readonly HotSpot[]
  /** Every peak and minimum of the run; the summary computes none of its own. */
  readonly extremes: Extremes
  /** The trusted peak on the first (coarser) mesh; null when no refined re-solve ran. */
  readonly peakBefore: PeakBefore | null
  /** The nodal safety factor (null without a yield strength) and the trusted mask it is read with. */
  readonly fields: { readonly safetyFactor: Float64Array | null; readonly trusted: Uint8Array }
  /** Each mesh body's own peak, for an assembly; null for a single body. */
  readonly bodyPeaks: readonly BodyPeak[] | null
  /** A nonlinear study's options and checks (PRD H10); null for a linear one. */
  readonly nonlinear: {
    readonly options: Nonlinear
    /** The study's plastic strain limit, a fraction; null: the default. */
    readonly limit: number | null
    /** The increment-size check's two solves; null when it could not run. */
    readonly increments: IncrementCheckRun | null
    /** The first mesh's trusted peak plastic strain; null when no refined re-solve ran. */
    readonly plasticBefore: PeakBefore | null
  } | null
  /** A linear run's largest rotation past small-deflection theory's limit, rad; null otherwise. */
  readonly rotation: { readonly value: number; readonly at: Vec3 } | null
}

const nice = (x: number): number => {
  const half = Math.round(x * 2) / 2
  return Math.max(0.5, half)
}

/**
 * One short sentence: why a singular stress is not a real value. Every singularity has a cause,
 * and none is answered by refining: its peak grows without limit as the mesh gets finer.
 */
const whyFor = (cause: SpotCause): string => {
  switch (cause.kind) {
    case "sharpEdge":
      return "A sharp inside corner has no finite peak stress; the real value depends on the corner radius."
    case "supportBoundary":
      return isRigidHold(cause)
        ? "The peak sits where the fixed support's rigid hold meets the free surface: it is set by how the part is held, not by the part, and refining won't settle it."
        : `The peak sits where the ${cause.support} support ends and the free surface begins, and it kept growing when the mesh there was halved: it is set by how the part is held, and refining won't settle it.`
    case "loadBoundary":
      return "The peak sits where the load ends abruptly, and it kept growing when the mesh there was halved: it is set by how the load is applied, and refining won't settle it."
    case "bondBoundary":
      return "The peak sits at the edge of a bonded joint, where the bond ends abruptly, and it kept growing when the mesh there was halved: it is set by how the joint is modelled, and refining won't settle it."
    case "contactBoundary":
      return "The peak sits at the edge of a contact face, where the pressure stops abruptly like at the edge of a flat punch, and it kept growing when the mesh there was halved: it is set by the sharp edge of the pressing body, and refining won't settle it."
    case "connectorBoundary":
      return "The peak sits at the edge of faces a connector holds rigid (a bolt's head or nut, a spring's or rigid link's faces): it is set by that simplification, not by the part, and refining won't settle it."
  }
}

/**
 * What every surface calls a singularity, from its cause: "the edge of the fixed support", "a
 * sharp corner". The callout, the legend and the verdict all say this; `region` says where.
 */
const singularName = (cause: SpotCause): string => {
  switch (cause.kind) {
    case "sharpEdge":
      return "a sharp corner"
    case "supportBoundary":
      return `the edge of the ${cause.support} support`
    case "loadBoundary":
      return "the edge of the load"
    case "bondBoundary":
      return "the edge of the bonded joint"
    case "contactBoundary":
      return "the edge of the contact"
    case "connectorBoundary":
      return cause.edge
  }
}

/** One short sentence for people: the modelling change a singularity asks for, never a refinement. */
export const adviceFor = (cause: SpotCause, globalSize: number): string => {
  switch (cause.kind) {
    case "sharpEdge":
      return `Add a fillet of at least ${nice(globalSize)} mm radius to the corner and run again.`
    case "supportBoundary":
      return "Hold the clamped mating face instead (a fixed or sliding support on the face the part is clamped against), or read the stress away from the hold."
    case "loadBoundary":
      return "Spread the load over the real contact area, or read the stress away from its edge."
    case "bondBoundary":
      return "Model the weld or adhesive fillet at the joint's edge, or read the stress away from it."
    case "contactBoundary":
      return "Round the edge of the pressing body in the CAD, or read the stress away from the edge of the contact."
    case "connectorBoundary":
      return "Read the stress away from it: a simplified connector cannot say what the plate sees right at a bolt head or a rigid face's edge."
  }
}

/** A place the convergence check compared between the two meshes. */
export interface ComparedSpot {
  readonly at: Vec3
  /** The place in words: "the inside corner". */
  readonly region: string
  /** Mean element edge length there in the first mesh, mm. */
  readonly localSize: number
  /** Change of the stress there when the mesh around it was halved, %. */
  readonly growthPct: number
}

/**
 * Halve the mesh again in a ball around a spot that did not converge: the cheapest refinement
 * that answers the warning. The ball (2 local element sizes) covers the zone the check compared.
 */
const refineAround = (s: Pick<ComparedSpot, "at" | "localSize">): SuggestedFix => ({
  cmd: "mesh.refine",
  around: { center: hundredths(s.at), radius: `${formatDataNumber(2 * s.localSize, 2)} mm` },
  size: `${formatDataNumber(s.localSize / 2, 2)} mm`,
})

/** The reported number on both meshes: the minimum safety factor, or the peak stress without a yield. */
export interface ComparedNumber extends Omit<ComparedSpot, "growthPct"> {
  readonly quantity: "safetyFactor" | "vonMises" | "plasticStrain"
  readonly before: number
  readonly after: number
  /** Whether the refined mesh is finer where the first mesh's peak was read. */
  readonly refined: boolean
}

const numberText = (q: ComparedNumber["quantity"], v: number) =>
  q === "safetyFactor"
    ? formatFactor(v)
    : q === "plasticStrain"
      ? `${strainText(v)} plastic strain`
      : `${formatNumber(v)} MPa`

/**
 * A plastic strain change smaller than this, outright, is held as converged whatever its ratio:
 * near first yield a 0.01% strain doubling to 0.02% is noise, not a mesh-dependent answer.
 */
const PLASTIC_STRAIN_NOISE = 2e-4

/** How far the reported number moved between the meshes, as the growth the limit is held to. */
const growthOf = (reported: ComparedNumber): number =>
  reported.quantity === "plasticStrain" &&
  Math.abs(reported.after - reported.before) <= PLASTIC_STRAIN_NOISE
    ? 0
    : (reported.after / reported.before - 1) * 100

/**
 * Whether the number the verdict reports held still when the mesh around the hot spots and the
 * trusted peak was halved. Moving more than GROWTH_LIMIT fails: the result depends on the mesh.
 */
export const convergenceCheck = (c: {
  /** The reported number on both meshes, where it is read; null when not compared. */
  readonly reported: ComparedNumber | null
  /** Hot spots that kept changing. */
  readonly unconverged: readonly ComparedSpot[]
  readonly hotSpots: number
  /** Where the error indicator is largest on the trusted surface, and its value (a ratio). */
  readonly largestError: { readonly region: string; readonly value: number } | null
  /** The trusted peak averaged and as element (unaveraged) values, MPa. */
  readonly averaging: { readonly averaged: number; readonly element: number } | null
}): Check => {
  const { reported, unconverged } = c
  const estimate = [
    ...(c.largestError === null
      ? []
      : [
          `The estimated error is largest at ${c.largestError.region} (indicator ${formatNumber(c.largestError.value, 2)}, relative to the part's mean stress).`,
        ]),
    ...(c.averaging === null || !(c.averaging.averaged > 0)
      ? []
      : [
          `Element values, not averaged, reach ${formatNumber(c.averaging.element)} MPa, ${formatPercent((c.averaging.element / c.averaging.averaged - 1) * 100)} above the averaged peak.`,
        ]),
  ]
  const withEstimate = (message: string) => [message, ...estimate].join(" ")
  if (reported === null) {
    return c.hotSpots === 0
      ? {
          id: "convergence",
          status: "pass",
          message: withEstimate("No hot spots needed a convergence check."),
        }
      : {
          id: "convergence",
          status: "warn",
          message: withEstimate(
            "The trusted peak could not be compared between meshes, so whether it depends on the mesh is unknown.",
          ),
        }
  }
  const peak = reported
  const growthPct = growthOf(reported)
  const name =
    reported.quantity === "safetyFactor"
      ? "safety factor"
      : reported.quantity === "plasticStrain"
        ? "peak plastic strain"
        : "peak stress"
  const change = `${numberText(reported.quantity, reported.before)} to ${numberText(reported.quantity, reported.after)} (${formatGrowth(growthPct)})`
  if (Math.abs(growthPct) > GROWTH_LIMIT * 100) {
    return {
      id: "convergence",
      status: "fail",
      message: withEstimate(
        `The ${name} depends on the mesh: it went from ${change} when the mesh at ${peak.region} was halved (limit ${GROWTH_LIMIT * 100}%). Refine the mesh at ${peak.region} and run again.`,
      ),
      value: growthPct,
      fix: refineAround(peak),
    }
  }
  if (!reported.refined) {
    return {
      id: "convergence",
      status: "warn",
      message: withEstimate(
        `The ${name} was not checked where it is read: the refined mesh could not be made finer there within its node budget. Refine the mesh at ${peak.region} for a reliable number.`,
      ),
      value: growthPct,
      fix: refineAround(peak),
    }
  }
  const worst = unconverged.reduce<ComparedSpot | undefined>(
    (w, s) => (w === undefined || Math.abs(s.growthPct) > Math.abs(w.growthPct) ? s : w),
    undefined,
  )
  if (worst !== undefined) {
    const notConverged = unconverged.map((u) => `${u.region} (${formatGrowth(u.growthPct)})`)
    return {
      id: "convergence",
      status: "warn",
      message: withEstimate(
        `The ${name} held within ${formatPercent(growthPct)}, but the stress is not converged at ${notConverged.join(", ")}. Refine the mesh at ${worst.region} for a reliable number.`,
      ),
      value: growthPct,
      fix: refineAround(worst),
    }
  }
  return {
    id: "convergence",
    status: "pass",
    message: withEstimate(
      `Converged: the ${name} went from ${change} when the mesh at the hot spots and at ${peak.region} was halved (limit ${GROWTH_LIMIT * 100}%).`,
    ),
    value: growthPct,
  }
}

/** A coordinate rounded to 0.01 mm for reading, never -0. */
const hundredth = (v: number): number => Math.round(v * 100) / 100 || 0
const hundredths = ([x, y, z]: Vec3): Vec3 => [hundredth(x), hundredth(y), hundredth(z)]

/** `{ fix }` when there is one, nothing otherwise (exactOptionalPropertyTypes). */
const withFix = (fix: SuggestedFix | undefined): { readonly fix?: SuggestedFix } =>
  fix === undefined ? {} : { fix }

/** What a run is judged against, as solved: written into its summary. */
export interface Judged {
  readonly target: number | null
  readonly limits: StaticSummary["limits"]
}

const UNJUDGED: Judged = { target: null, limits: { yield: null, maxDisplacement: null } }

/** The criteria and yield a run of `criteria` on `material` is judged against. */
export const judgedBy = (
  criteria: StaticCriteria,
  material: { readonly yield: number | null },
): Judged => ({
  target: criteria.targetSafetyFactor,
  limits: {
    yield: material.yield,
    maxDisplacement:
      criteria.maxDisplacement === null
        ? null
        : { value: criteria.maxDisplacement.value, text: criteria.maxDisplacement.text },
  },
})

export const refusedSummary = (
  headline: string,
  detail: string,
  notes: readonly string[],
  checks: readonly Check[],
  run: RunInfo,
  appliedTotal: Vec3,
  mesh: StaticSummary["mesh"],
  judged: Judged = UNJUDGED,
): StaticSummary => ({
  analysis: "static",
  status: "refused",
  verdict: refusedVerdict(headline, detail, [...notes]),
  quality: { badge: "red", checks: [...checks] },
  peaks: {
    governing: null,
    vonMises: { value: null, unit: "MPa", trusted: false, min: null },
    displacement: { value: null, unit: "mm", at: ORIGIN, region: "", min: null },
    safetyFactor: { min: null, target: judged.target, belowTarget: null },
  },
  reactions: [],
  appliedTotal,
  mesh,
  run,
  singularities: [],
  limits: judged.limits,
  units: UNITS,
})

export const buildSummary = (input: SummaryInput): StaticSummary => {
  const { ready, solved, assessments, unchecked, extremes, peakBefore } = input
  const { mesh, result, quality } = solved
  // An assembly's verdict speaks of its governing body: with several materials, the body whose own
  // stress over its own yield is least.
  const multi = solved.materials.table.length > 1
  // One material: the weakest point is the peak. Several: where the least safety factor is.
  const peak = extremes.vonMises?.max
  const weakestPlace = multi ? (extremes.safetyFactor?.min ?? peak) : peak
  const rows = bodyRows(
    ready,
    mesh.bodies.ids,
    input.bodyPeaks,
    weakestPlace === undefined ? [] : bodiesAtNode(mesh, weakestPlace.node),
  )
  const ruling = rows === null ? null : governingRow(rows)
  const props = (multi && ruling !== null ? ruling.material : solved.materials.table[0]).properties
  const printed = solved.materials.table.some((m) => m.properties.printed)
  const { criteria } = input
  const judged = judgedBy(criteria, props)
  const target = judged.target
  const meshSummary = {
    nodes: quality.nodes,
    elements: quality.elements,
    size: solved.globalSize,
  }
  // With large deformation the loads and reactions act on the deformed part: moments about it.
  const nonlinearIn = input.nonlinear
  const deformed = nonlinearIn?.options.largeDeformation === true
  const balanceNodes = deformed
    ? mesh.nodes.map((x, i) => x + (result.displacement[i] ?? 0))
    : mesh.nodes
  const equilibrium = equilibriumCheck(result, balanceNodes)
  const meshQuality = meshCheck(quality)
  const ties = tiesCheck({
    geometry: ready.geometry,
    mesh,
    ties: solved.ties,
    misses: result.tieMisses,
    globalSize: solved.globalSize,
  })
  const balanced = bodyBalanceCheck({
    mesh: deformed ? { ...mesh, nodes: balanceNodes } : mesh,
    bodyCount: mesh.bodies.ids.length,
    integrationStress: result.integrationStress,
    nodalLoads: result.nodalLoads,
    nodalReactions: result.nodalReactions,
    tieNodes: new Set([
      ...solved.ties.flatMap((t) => t.faces.flat().flatMap((f) => mesh.faceNodeSets[f] ?? [])),
      // A connector's spider passes force to its body there, as a joint does.
      ...spiderNodes(solved.connectors),
    ]),
    contactForces: solved.contact?.bodyForces ?? [],
    names: mesh.bodies.ids.map((id) => bodyWords(ready.geometry, id)),
  })
  const indexOfBody = new Map(mesh.bodies.ids.map((id, k) => [id, k]))
  const preload = judgePreload({
    sources: solved.connectors,
    result,
    contacts: solved.contactPairs,
    interfaceBodies: new Map(
      ready.geometry.index.interfaces.map((i) => [i.id as string, i.bodies] as const),
    ),
    bonded: bondedInterfaces(ready.study, ready.geometry),
    bodyName: (id) => bodyWords(ready.geometry, id),
    mesh,
    modulusOf: (id) =>
      solved.materials.table[solved.materials.ofBody[indexOfBody.get(id) ?? 0] ?? 0]?.properties
        .E ?? Number.NaN,
  })
  const connectorRowsOf = connectorRows(solved.connectors, result.connectors, preload.rows)
  const carried = connectorsCheck(solved.connectors, result.connectors)
  const tolerance = solved.globalSize
  const region = (p: Vec3) => regionAt(ready.geometry, mesh, p, tolerance).name
  const overlaps = freeOverlaps(mesh, solved.free, result.displacement)
  const balancedWithOverlap = withOverlap(balanced, overlaps, region)
  const contactCheck = solved.contact?.check ?? null
  const tieChecks = [ties, balancedWithOverlap, carried, preload.check, contactCheck].filter(
    (c) => c !== null,
  )
  const interfaces: InterfaceResult[] = [
    ...solved.free.map((pair): InterfaceResult => {
      const o = overlaps.find((x) => x.pair === pair)
      return {
        between: [pair.between[0], pair.between[1]],
        kind: "free",
        overlap: o === undefined ? null : { depth: o.depth, at: o.at, region: region(o.at) },
      }
    }),
    ...(solved.contact?.interfaces ?? []),
  ]
  const assemblyFields = {
    ...(interfaces.length === 0 ? {} : { interfaces }),
    ...(solved.contact === null ? {} : { increments: solved.contact.increments }),
    ...(preload.joints.length === 0 ? {} : { joints: preload.joints }),
  }
  // A refused run still says how its pairs ended and how the contact solve went.
  const refuse = (...args: Parameters<typeof refusedSummary>): StaticSummary => ({
    ...refusedSummary(...args),
    ...assemblyFields,
  })
  const refusal = solved.contact?.refusal ?? null
  if (refusal !== null) {
    return refuse(
      refusal.headline,
      refusal.detail,
      [],
      [rigidBodyPass, equilibrium, meshQuality, ...tieChecks, solverCheck(result.warnings)],
      solved.run,
      result.appliedTotal,
      meshSummary,
      judged,
    )
  }
  if (ties?.status === "fail") {
    return refuse(
      TIE_REFUSAL,
      ties.message,
      [],
      [rigidBodyPass, equilibrium, meshQuality, ...tieChecks, solverCheck(result.warnings)],
      solved.run,
      result.appliedTotal,
      meshSummary,
      judged,
    )
  }
  const fatal = [
    equilibrium,
    meshQuality,
    ...(balancedWithOverlap === null ? [] : [balancedWithOverlap]),
    ...(carried === null ? [] : [carried]),
    ...(preload.check === null ? [] : [preload.check]),
  ].filter((c) => c.status === "fail")
  if (fatal.length > 0) {
    return refuse(
      QUALITY_REFUSAL.headline,
      QUALITY_REFUSAL.detail,
      QUALITY_REFUSAL.notes,
      [rigidBodyPass, equilibrium, meshQuality, ...tieChecks, solverCheck(result.warnings)],
      solved.run,
      result.appliedTotal,
      meshSummary,
      judged,
    )
  }

  const singular = distinctSingular(assessments)
  /**
   * A singularity is named by its feature, apart from any point near it: a sharp edge by the edge,
   * the edge of a support or load by what is held or loaded, so a fillet or chamfer the edge runs
   * along is never named as the singular place.
   */
  const singularRegion = (a: SingularAssessment): string => {
    const { cause } = a
    if (cause.kind !== "sharpEdge") {
      const held = facesPlace(ready.geometry.places, [cause.face])
      switch (cause.kind) {
        case "supportBoundary":
          return `the edge of the ${cause.support} support on ${held}`
        case "loadBoundary":
          return `the edge of the load on ${held}`
        case "bondBoundary": {
          const pair = solved.ties.find((t) => t.faces.some((side) => side.includes(cause.face)))
          return pair === undefined
            ? `the edge of the bonded joint on ${held}`
            : `the edge of the bond between ${pair.between[0]} and ${pair.between[1]}`
        }
        case "contactBoundary":
          return `the edge of the contact on ${held}`
        case "connectorBoundary":
          return cause.edge
      }
    }
    const id = singularEdge(mesh, ready.geometry, a)
    const edge = id === null ? undefined : ready.geometry.index.edges.find((e) => e.id === id)
    return edge === undefined ? region(a.spot.at) : edgeName(ready.geometry.places, edge)
  }
  const trustedTolerance = trustedNamingTolerance(tolerance, assessments)
  /** Where the part is weakest: the trusted peak's node, its place and the faces it lies on. */
  const governingAt = (p: Vec3): GoverningPoint => {
    const r = regionAt(ready.geometry, mesh, p, trustedTolerance)
    const [face, ...more] = r.faces
    // A surface node always lies on a face of the part.
    if (face === undefined) throw new Error(`the trusted peak at ${p.join(", ")} is on no face`)
    return {
      at: p,
      region: r.name,
      faces: [face, ...more],
      ...(ruling === null ? {} : { body: ruling.handle }),
    }
  }
  // A spot inside an excluded region belongs to its singular feature: refining there cannot help.
  const unconverged = assessments.filter(
    (a) => a.kind === "unconverged" && input.fields.trusted[nearestNode(mesh, a.spot.at)] === 1,
  )

  // Peaks and minima: read from the run's extremes, never recomputed here.
  const placed = (e: Extreme) => ({ value: e.value, at: e.at, region: region(e.at) })
  const location = (e: Extreme | undefined) => (e === undefined ? null : placed(e))
  const peakValue = peak?.value ?? null
  const governing =
    peak === undefined || weakestPlace === undefined ? null : governingAt(weakestPlace.at)
  const weakestStress = multi ? (ruling?.peak.vonMises ?? peakValue) : peakValue
  // The reported number on both meshes. One material and one yield, so the minimum safety factor
  // is yield / the trusted peak on each mesh, read at the same exclusion.
  const yieldStrength = multi ? null : props.yield
  const reported: ComparedNumber | null =
    peakValue === null ||
    !(peakValue > 0) ||
    governing === null ||
    peakBefore === null ||
    !(peakBefore.vonMises > 0)
      ? null
      : {
          at: governing.at,
          region: governing.region,
          localSize: localSizeAt(governing.at, assessments, solved.globalSize),
          refined: peakBefore.refined,
          ...(yieldStrength === null
            ? { quantity: "vonMises", before: peakBefore.vonMises, after: peakValue }
            : {
                quantity: "safetyFactor",
                before: safetyFactorOf(yieldStrength, peakBefore.vonMises),
                after: safetyFactorOf(yieldStrength, peakValue),
              }),
        }
  // With plasticity and a yielding part, the number the verdict reads is the peak plastic strain:
  // that is what the convergence check compares between the meshes.
  const plasticPeak = extremes.plasticStrain?.max
  const plasticBefore = nonlinearIn?.plasticBefore ?? null
  const plasticReported: ComparedNumber | null =
    plasticPeak === undefined ||
    !(plasticPeak.value > PLASTIC_ROUND_OFF) ||
    plasticBefore === null ||
    !(plasticBefore.vonMises > PLASTIC_ROUND_OFF)
      ? null
      : {
          at: plasticPeak.at,
          region: region(plasticPeak.at),
          localSize: localSizeAt(plasticPeak.at, assessments, solved.globalSize),
          refined: plasticBefore.refined,
          quantity: "plasticStrain",
          before: plasticBefore.vonMises,
          after: plasticPeak.value,
        }
  const compared = plasticReported ?? reported
  const peakGrowth = reported === null ? null : (reported.after / reported.before - 1) * 100
  const peakConverged = peakGrowth === null || Math.abs(peakGrowth) <= GROWTH_LIMIT * 100
  const plasticGrowth = plasticReported === null ? null : growthOf(plasticReported)
  const plasticConverged = plasticGrowth === null || Math.abs(plasticGrowth) <= GROWTH_LIMIT * 100
  const disp = extremes.displacement?.max
  const dispValue = disp?.value ?? 0
  const dispAt = disp?.at ?? ORIGIN
  // An unstressed part has no meaningful safety factor (the field is capped there).
  const weakest = peakValue !== null && peakValue > 0 ? extremes.safetyFactor?.min : undefined
  const minSf = weakest?.value ?? null
  const errorPeak = extremes.error?.max
  const elementPeak = extremes.vonMisesElement?.max

  // Quality checks.
  const factors = input.fields.safetyFactor
  const besideBonds =
    weakestPlace === undefined
      ? []
      : bondStresses(mesh, solved.ties, {
          trusted: input.fields.trusted,
          demand: minSf === null || factors === null ? result.vonMises : factors.map((f) => 1 / f),
          weakest: weakestPlace.node,
        })
  const bondChecks = tieChecks.map((c) =>
    c !== ties || peakValue === null
      ? c
      : withBondStress(
          c,
          besideBonds,
          minSf === null
            ? { quantity: "vonMises", value: peakValue }
            : { quantity: "safetyFactor", value: minSf },
        ),
  )
  const uncheckedNote =
    unchecked.length === 0
      ? ""
      : ` ${unchecked.length} hot spot${unchecked.length === 1 ? " was" : "s were"} not checked, because refining there would more than double the model: ${unchecked.map((s) => region(s.at)).join("; ")}. Check ${unchecked.length === 1 ? "it" : "them"} with mesh.refine on ${unchecked.length === 1 ? "that face" : "those faces"}.`
  const singularityCheck: Check =
    singular.length > 0
      ? {
          id: "singularity",
          status: "warn",
          message: `${singular.length} stress singularit${singular.length === 1 ? "y" : "ies"} excluded from the peak: ${singular.map((a) => `${singularRegion(a)} (${formatGrowth(a.growthPct)})`).join("; ")}.${uncheckedNote}`,
          value: Math.max(...singular.map((a) => a.growthPct)),
        }
      : {
          id: "singularity",
          status: unchecked.length > 0 ? "warn" : "pass",
          message:
            (assessments.length === 0
              ? unchecked.length === 0
                ? "No stress hot spots to check."
                : "No hot spot was checked for singularities."
              : "No singularities: no hot spot on a sharp corner or support edge kept growing with a finer mesh.") +
            uncheckedNote,
        }
  const comparedSpot = (a: SpotAssessment): ComparedSpot => ({
    at: a.spot.at,
    region: region(a.spot.at),
    localSize: a.spot.localSize,
    growthPct: a.growthPct,
  })
  const convergence = convergenceCheck({
    reported: compared,
    unconverged: unconverged.map(comparedSpot),
    hotSpots: assessments.length,
    largestError:
      errorPeak === undefined ? null : { region: region(errorPeak.at), value: errorPeak.value },
    averaging:
      peakValue === null || elementPeak === undefined
        ? null
        : { averaged: peakValue, element: elementPeak.value },
  })
  const judgedNonlinear =
    nonlinearIn === null
      ? null
      : judgeNonlinear({
          options: nonlinearIn.options,
          mesh,
          result,
          trusted: input.fields.trusted,
          limit: nonlinearIn.limit,
          material: nodeMaterials(
            mesh,
            (e) => materialOfElement(solved.materials)(e).properties,
            nonlinearIn.limit,
          ),
          increments: nonlinearIn.increments,
          region,
        })
  const rotation =
    input.rotation === null
      ? null
      : { value: input.rotation.value, at: input.rotation.at, region: region(input.rotation.at) }
  const incrementGate: readonly Check[] =
    nonlinearIn !== null && nonlinearIn.increments === null
      ? [
          {
            id: "incrementSize",
            status: "warn",
            message:
              "The check with half the load step did not finish, so whether the answer depends on the step size is unknown.",
          },
        ]
      : []
  const checks = [
    rigidBodyPass,
    equilibrium,
    meshQuality,
    singularityCheck,
    convergence,
    ...bondChecks,
    ...(judgedNonlinear?.checks ?? []),
    ...incrementGate,
    ...(rotation === null ? [] : [rotationCheck(rotation)]),
    solverCheck(result.warnings),
  ]

  // Verdict. A bolt weaker than the part governs it: its safety factor is judged with the part's.
  const weakestBolt = connectorRowsOf
    .filter((r) => r.safetyFactor !== null)
    .reduce<ConnectorRow | null>(
      (w, r) => (w === null || (r.safetyFactor ?? Infinity) < (w.safetyFactor ?? Infinity) ? r : w),
      null,
    )
  const boltSf = weakestBolt?.safetyFactor ?? null
  const boltGoverns = boltSf !== null && (minSf === null || boltSf < minSf)
  const plasticVerdict = judgedNonlinear?.verdict ?? null
  const motion: Motion = deformed
    ? { kind: "large" }
    : smallMotion(dispValue, ready.geometry.diagonal)
  const verdict = verdictOf({
    criteria,
    motion,
    minSf: boltGoverns ? boltSf : minSf,
    displacement: dispValue,
    peakVonMises: peakValue,
    material: props,
    separation: preload.separation,
    ...(plasticVerdict === null ? {} : { plastic: plasticVerdict }),
  })
  // The detail is one sentence: where the part is weakest. Everything else that qualifies the
  // verdict has its own field: singularities explain themselves, checks carry their warnings,
  // and notes hold what is said nowhere else.
  const partDetail = verdictDetail({
    weakest:
      weakestStress === null || governing === null
        ? null
        : { vonMises: weakestStress, point: governing },
    displacement: dispValue,
    displacementRegion: region(dispAt),
    material: props,
  })
  const detail =
    boltGoverns && weakestBolt !== null
      ? `Weakest is ${weakestBolt.name}: tension ${formatNumber(convert("force", weakestBolt.axial, "N", "kN"), 3)} kN, safety factor ${formatFactor(weakestBolt.safetyFactor ?? 0)} against its ${weakestBolt.bolt === undefined ? "limit" : `${formatNumber(weakestBolt.bolt.limit)} MPa proof stress`}.`
      : partDetail
  const verdictSaid = verdictNotes({ criteria, material: props, plastic: plasticVerdict !== null })
  // What the response says about the inputs (spec 51 L6, L7) comes first: a unit slip undoes
  // every other reading of the result.
  const responseSaid = responseNotes({
    study: ready.study,
    minSf,
    displacement: dispValue,
    motion,
  })
  const notes = [
    ...responseSaid.notes,
    ...loadIntoSupportNotes(ready.study, ready.geometry),
    ...gluedNotes(ready.study, ready.geometry),
    ...tieNotes(solved.ties),
    ...(solved.contact?.notes ?? []),
    ...connectorNotes(connectorRowsOf),
    ...preload.notes,
    ...(judgedNonlinear?.notes ?? []),
    ...verdictSaid.notes,
  ]
  const fix = responseSaid.fix ?? verdictSaid.fix
  const final = concluded({ ...verdict, detail, notes: [...notes], ...withFix(fix) }, checks)
  const status: Status = final.badge !== "green" || printed ? "warning" : "ok"

  return {
    analysis: "static",
    status,
    verdict: final.verdict,
    quality: final.quality,
    peaks: {
      governing,
      vonMises: {
        value: peakValue,
        unit: "MPa",
        trusted: peakValue !== null && peakConverged,
        min: location(extremes.vonMises?.min),
      },
      displacement: {
        value: dispValue,
        unit: "mm",
        at: dispAt,
        region: region(dispAt),
        min: location(extremes.displacement?.min),
      },
      safetyFactor: {
        min: minSf,
        target,
        // Against the target, or 1 (yield) without one: what the below-target view splits at.
        belowTarget:
          minSf === null || input.fields.safetyFactor === null
            ? null
            : belowTargetShare(mesh, input.fields.safetyFactor, input.fields.trusted, target ?? 1),
      },
      ...(elementPeak === undefined ? {} : { vonMisesElement: placed(elementPeak) }),
      ...(errorPeak === undefined ? {} : { error: placed(errorPeak) }),
    },
    reactions: reactionsByItem(ready, solved),
    appliedTotal: result.appliedTotal,
    ...(connectorRowsOf.length === 0 ? {} : { connectors: connectorRowsOf }),
    mesh: meshSummary,
    run: solved.run,
    singularities: singular.map((a) => ({
      at: a.spot.at,
      name: singularName(a.cause),
      region: singularRegion(a),
      ...(a.cause.kind === "sharpEdge" ? { edge: a.cause.edge } : {}),
      growthPct: a.growthPct,
      stress: { first: a.before, refined: a.after },
      why: whyFor(a.cause),
      advice: adviceFor(a.cause, solved.globalSize),
    })),
    limits: judged.limits,
    ...(rows === null ? {} : { bodies: summaryBodies(rows) }),
    ...assemblyFields,
    ...(judgedNonlinear === null
      ? {}
      : {
          nonlinear: {
            ...judgedNonlinear.block,
            plasticStrain:
              judgedNonlinear.block.plasticStrain === null
                ? null
                : { ...judgedNonlinear.block.plasticStrain, trusted: plasticConverged },
          },
        }),
    ...(rotation === null ? {} : { largeRotation: rotation }),
    units: UNITS,
  }
}

/** A plastic strain below this is round-off, not yield. */
const PLASTIC_ROUND_OFF = 1e-6

/** The element size at a point: that of the nearest checked hot spot, else the global size. */
const localSizeAt = (p: Vec3, assessments: readonly SpotAssessment[], globalSize: number) => {
  const nearest = assessments.reduce<SpotAssessment | undefined>(
    (n, a) => (n === undefined || norm(sub(a.spot.at, p)) < norm(sub(n.spot.at, p)) ? a : n),
    undefined,
  )
  return nearest?.spot.localSize ?? globalSize
}

const reactionsByItem = (ready: ReadyStudy, solved: Solved): StaticSummary["reactions"] => {
  const totals = new Map<ItemId, Vec3>()
  solved.reactionOwners.forEach((owner, i) => {
    const r = solved.result.reactions[i] ?? ORIGIN
    totals.set(owner, vecAdd(totals.get(owner) ?? ORIGIN, r))
  })
  return [...totals].map(([itemId, force]) => {
    const item = findItem(ready.study, itemId)
    const name =
      item?.command.name ?? (item?.kind === "support" ? `${item.command.kind} support` : itemId)
    return { itemId, name, force, magnitude: norm(force) }
  })
}
