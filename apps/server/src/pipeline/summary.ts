import {
  type ItemId,
  type ResultSummary,
  type SuggestedFix,
  type Vec3,
  formatCount,
  formatGrowth,
  formatNumber,
  formatPercent,
} from "@loadpath/contracts"
import type { MeshQuality, VolumeMesh } from "@loadpath/mesher-gmsh"
import { type SolveResult, resultBalance } from "@loadpath/solver-calculix"
import { VERDICT_PASS, findItem, verdictOf } from "@loadpath/study"
import type { Extreme, Extremes } from "./extremes.ts"
import { regionAt } from "./regions.ts"
import type { ReadyStudy } from "./request.ts"
import { GROWTH_LIMIT, type HotSpot, type SpotAssessment } from "./singularity.ts"

/*
 * Turns a solved model into a ResultSummary: quality checks, trusted peaks, verdict. Every
 * number leaves with the checks that qualify it (principles 1 and 2).
 */

type Check = ResultSummary["quality"]["checks"][number]
type Status = ResultSummary["status"]

const UNITS = { length: "mm", force: "N", stress: "MPa" } as const
const ORIGIN: Vec3 = [0, 0, 0]

export const EQUILIBRIUM_PASS = 1e-3
const EQUILIBRIUM_WARN = 1e-2
/** Mesh check: amber when more than this fraction of elements has SICN below 0.2. */
export const POOR_ELEMENT_LIMIT = 0.01

const vecAdd = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const norm = (v: Vec3): number => Math.hypot(v[0], v[1], v[2])

/** Force and moment balance of a solution on a mesh with these nodes (xyz). */
export const equilibriumCheck = (result: SolveResult, nodes: Float64Array): Check => {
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

export const rigidBodyPass: Check = {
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
}

export interface SummaryInput {
  readonly ready: ReadyStudy
  /** The model the numbers come from (the refined one when the singularity check ran). */
  readonly solved: Solved
  readonly assessments: readonly SpotAssessment[]
  /** Hot spots the singularity check left out to keep the re-solve within its node budget. */
  readonly unchecked: readonly HotSpot[]
  /** Every peak and minimum of the run; the summary computes none of its own. */
  readonly extremes: Extremes
  /**
   * The trusted peak on the first (coarser) mesh, singular features excluded the same way; null
   * when no refined re-solve ran.
   */
  readonly trustedPeakBefore: number | null
}

const nice = (x: number): number => {
  const half = Math.round(x * 2) / 2
  return Math.max(0.5, half)
}

/** One short sentence: why a singular stress is not a real value. */
const whyFor = (a: SpotAssessment): string => {
  switch (a.cause?.kind) {
    case "sharpEdge":
      return "A sharp inside corner has no finite peak stress; the real value depends on the corner radius."
    case "supportBoundary":
      return "A perfectly rigid support concentrates stress at its edge that a real fastener would not."
    case "loadBoundary":
      return "A load that ends abruptly concentrates stress at its edge."
    default:
      return "It kept growing when the mesh there was halved."
  }
}

/** One short sentence: what to do about a singularity. */
export const adviceFor = (a: SpotAssessment, globalSize: number): string => {
  switch (a.cause?.kind) {
    case "sharpEdge":
      return `Add a fillet of at least ${nice(globalSize)} mm radius to the corner and run again.`
    case "supportBoundary":
      return "Model the fastener with a pinned support, or read the stress a short distance from the edge."
    case "loadBoundary":
      return "Spread the load over the real contact area, or read the stress a short distance from its edge."
    default:
      return "Refine the mesh here and run again."
  }
}

/** Whether the trusted peak held still when the mesh around the hot spots was halved. */
export const convergenceCheck = (c: {
  /** Change of the trusted peak between the meshes, %; null when it could not be compared. */
  readonly growthPct: number | null
  /** Hot spots that kept changing, in words: "the inside corner (+9%)". */
  readonly unconverged: readonly string[]
  readonly hotSpots: number
}): Check => {
  const { growthPct, unconverged } = c
  if (growthPct === null) {
    return {
      id: "convergence",
      status: "pass",
      message:
        c.hotSpots === 0
          ? "No hot spots needed a convergence check."
          : "The trusted peak could not be compared between meshes.",
    }
  }
  const converged = Math.abs(growthPct) <= GROWTH_LIMIT * 100
  if (!converged || unconverged.length > 0) {
    return {
      id: "convergence",
      status: "warn",
      message: `${converged ? "" : `The trusted peak stress changed ${formatPercent(growthPct)} when the mesh around the hot spots was halved (limit ${GROWTH_LIMIT * 100}%). `}${unconverged.length > 0 ? `Not converged at ${unconverged.join(", ")}. ` : ""}Use a finer mesh, or refine the mesh there, for a reliable number.`,
      value: growthPct,
      fix: { cmd: "mesh.set", size: "fine" },
    }
  }
  return {
    id: "convergence",
    status: "pass",
    message: `Converged: the trusted peak stress changed ${formatPercent(growthPct)} when the mesh around the hot spots was halved (limit ${GROWTH_LIMIT * 100}%).`,
    value: growthPct,
  }
}

/** The command that follows the advice, when there is one: refining the mesh at a spot of unknown cause. */
export const singularityFix = (a: SpotAssessment, globalSize: number): SuggestedFix | undefined =>
  a.cause === null
    ? {
        cmd: "mesh.refine",
        target: { query: { near: [...a.spot.at], count: 1 } },
        size: `${nice(globalSize / 2)} mm`,
      }
    : undefined

/** `{ fix }` when there is one, nothing otherwise (exactOptionalPropertyTypes). */
const withFix = (fix: SuggestedFix | undefined): { readonly fix?: SuggestedFix } =>
  fix === undefined ? {} : { fix }

export const refusedSummary = (
  headline: string,
  detail: string,
  notes: readonly string[],
  checks: readonly Check[],
  appliedTotal: Vec3 = ORIGIN,
  mesh: ResultSummary["mesh"] = { nodes: 0, elements: 0, size: 0 },
  target: number | null = null,
): ResultSummary => ({
  status: "refused",
  verdict: { outcome: "refused", headline, detail, pass: VERDICT_PASS.refused, notes: [...notes] },
  quality: { badge: "red", checks: [...checks] },
  peaks: {
    vonMises: { value: null, unit: "MPa", at: ORIGIN, region: "", trusted: false, min: null },
    displacement: { value: null, unit: "mm", at: ORIGIN, region: "", min: null },
    safetyFactor: { min: null, target, at: ORIGIN },
  },
  reactions: [],
  appliedTotal,
  mesh,
  singularities: [],
  units: UNITS,
})

export const buildSummary = (input: SummaryInput): ResultSummary => {
  const { ready, solved, assessments, unchecked, extremes, trustedPeakBefore } = input
  const { mesh, result, quality } = solved
  const props = ready.material.properties
  const criteria = ready.study.criteria
  const target = criteria.targetSafetyFactor
  const meshSummary = {
    nodes: quality.nodes,
    elements: quality.elements,
    size: solved.globalSize,
  }
  const equilibrium = equilibriumCheck(result, mesh.nodes)
  const meshQuality = meshCheck(quality)
  const fatal = [equilibrium, meshQuality].filter((c) => c.status === "fail")
  if (fatal.length > 0) {
    return refusedSummary(
      "No result: the solution failed its quality checks.",
      "Numbers are withheld rather than shown wrong.",
      ["Try a different mesh size and run again; if it repeats, report it with the study file."],
      [rigidBodyPass, equilibrium, meshQuality, solverCheck(result.warnings)],
      result.appliedTotal,
      meshSummary,
      target,
    )
  }

  const tolerance = solved.globalSize
  const region = (p: Vec3) => regionAt(ready.geometry, mesh, p, tolerance).name
  const singular = assessments.filter((a) => a.kind === "singularity")
  const unconverged = assessments.filter((a) => a.kind === "unconverged")

  // Peaks and minima: read from the run's extremes, never recomputed here.
  const location = (e: Extreme | undefined) =>
    e === undefined ? null : { value: e.value, at: e.at, region: region(e.at) }
  const peak = extremes.vonMises?.max
  const peakValue = peak?.value ?? null
  const peakAt = peak?.at ?? ORIGIN
  const peakRegion = peak === undefined ? "" : region(peak.at)
  const peakGrowth =
    peakValue === null || trustedPeakBefore === null || !(trustedPeakBefore > 0)
      ? null
      : (peakValue / trustedPeakBefore - 1) * 100
  const peakConverged = peakGrowth === null || Math.abs(peakGrowth) <= GROWTH_LIMIT * 100
  const disp = extremes.displacement?.max
  const dispValue = disp?.value ?? 0
  const dispAt = disp?.at ?? ORIGIN
  // An unstressed part has no meaningful safety factor (the field is capped there).
  const weakest = peakValue !== null && peakValue > 0 ? extremes.safetyFactor?.min : undefined
  const minSf = weakest?.value ?? null

  // Quality checks.
  const uncheckedNote =
    unchecked.length === 0
      ? ""
      : ` ${unchecked.length} hot spot${unchecked.length === 1 ? " was" : "s were"} not checked, because refining there would more than double the model: ${unchecked.map((s) => region(s.at)).join("; ")}; check ${unchecked.length === 1 ? "it" : "them"} with mesh.refine on ${unchecked.length === 1 ? "that face" : "those faces"}.`
  const singularityCheck: Check =
    singular.length > 0
      ? {
          id: "singularity",
          status: "warn",
          message: `${singular.length} stress singularit${singular.length === 1 ? "y" : "ies"} excluded from the peak: ${singular.map((a) => `${region(a.spot.at)} (${formatGrowth(a.growthPct)})`).join("; ")}.${uncheckedNote}`,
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
  const convergence = convergenceCheck({
    growthPct: peakGrowth,
    unconverged: unconverged.map((u) => `${region(u.spot.at)} (${formatGrowth(u.growthPct)})`),
    hotSpots: assessments.length,
  })
  const checks = [
    rigidBodyPass,
    equilibrium,
    meshQuality,
    singularityCheck,
    convergence,
    solverCheck(result.warnings),
  ]
  const badge = checks.some((c) => c.status === "fail")
    ? "red"
    : checks.some((c) => c.status === "warn")
      ? "amber"
      : "green"
  const status: Status = badge !== "green" || props.printed ? "warning" : "ok"

  // Verdict.
  const maxDisp = criteria.maxDisplacement
  const verdict = verdictOf({
    criteria,
    minSf,
    displacement: dispValue,
    peakVonMises: peakValue,
    material: props,
  })
  // The detail is one sentence: where the part is weakest. Everything else that qualifies the
  // verdict has its own field: singularities explain themselves, checks carry their warnings,
  // and notes hold what is said nowhere else.
  const detail =
    peakValue === null
      ? `Largest displacement ${formatNumber(dispValue, 3)} mm at ${region(dispAt)}.`
      : `Weakest at ${peakRegion}: von Mises ${formatNumber(peakValue)} MPa${props.yield === null ? "" : ` against a yield strength of ${formatNumber(props.yield)} MPa`}.`
  const notes: string[] = []
  if (props.printed) {
    notes.push(
      `${props.name} is printed: it is weaker across its layers (often half as strong) than these properties assume, so this result is optimistic. Orient the print so loads run along the layers, or use a larger safety target.`,
    )
  }
  const noCriteria = target === null && maxDisp === null
  if (noCriteria) {
    notes.push("No pass/fail target is set: set a target safety factor to get a pass or fail.")
  }

  return {
    status,
    verdict: {
      ...verdict,
      detail,
      notes,
      ...withFix(noCriteria ? { cmd: "study.set", targetSafetyFactor: 2 } : undefined),
    },
    quality: { badge, checks },
    peaks: {
      vonMises: {
        value: peakValue,
        unit: "MPa",
        at: peakAt,
        region: peakRegion,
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
      safetyFactor: { min: minSf, target, at: weakest?.at ?? peakAt },
    },
    reactions: reactionsByItem(ready, solved),
    appliedTotal: result.appliedTotal,
    mesh: meshSummary,
    singularities: singular.map((a) => ({
      at: a.spot.at,
      region: region(a.spot.at),
      ...(a.cause?.kind === "sharpEdge" ? { edge: a.cause.edge } : {}),
      growthPct: a.growthPct,
      why: whyFor(a),
      advice: adviceFor(a, solved.globalSize),
      ...withFix(singularityFix(a, solved.globalSize)),
    })),
    units: UNITS,
  }
}

const reactionsByItem = (ready: ReadyStudy, solved: Solved): ResultSummary["reactions"] => {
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
