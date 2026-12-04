import { Result, Schema } from "effect"
import {
  formatGrowth,
  formatPercent,
  materialLibrary,
  parseQuantity,
  StudySnapshotSchema,
  type Author,
  type MaterialProperties,
  type GoverningPoint,
  type ResultSummary,
  type StaticSummary,
  type ModalSummary,
  type BucklingSummary,
  type ThermalSummary,
  type StudySnapshot,
  type Vec3,
  type FaceId,
} from "@loadpath/contracts"
import {
  QUALITY_REFUSAL,
  VERDICT_PASS,
  badgeOf,
  verdictDetail,
  verdictNotes,
  verdictOf,
  type StaticCriteria,
} from "@loadpath/study"

/*
 * Solved-study fixtures for the gallery and the tests that render it. A summary is built the way
 * the server builds one: the verdict, its headline and pass from study's `verdictOf`, the badge
 * from `badgeOf`, the detail and notes from study's builders. So a fixture's words always agree
 * with its numbers and criteria, and say what the server would say. Snapshots are written as the
 * wire JSON and decoded with the contract schema, so a fixture the server could not send does not
 * load.
 */

export type Check = ResultSummary["quality"]["checks"][number]
export type Spot = StaticSummary["singularities"][number]
type SnapshotJson = typeof StudySnapshotSchema.Encoded
type Material = NonNullable<SnapshotJson["material"]>

export const MAYA: Author = { kind: "human", name: "Maya Chen" }
export const CLAUDE: Author = { kind: "agent", name: "Claude" }

/** Every quality check passing, in the server's words. */
export const PASS_CHECKS: readonly Check[] = [
  {
    id: "rigidBody",
    status: "pass",
    message: "The supports hold the part: no free rigid-body motion.",
  },
  {
    id: "equilibrium",
    status: "pass",
    message: "Reactions balance the applied loads within 0.0001% (limit 0.1%).",
    value: 0.0001,
  },
  {
    id: "mesh",
    status: "pass",
    message: "26,001 elements, 0.0001% poorly shaped (limit 1%), minimum quality 0.31.",
    value: 0.0001,
  },
  { id: "singularity", status: "pass", message: "No stress singularities found." },
  {
    id: "convergence",
    status: "pass",
    message:
      "Converged: the trusted peak stress changed 1.2% when the mesh around the hot spots was halved (limit 5%).",
    value: 1.2,
  },
  { id: "solver", status: "pass", message: "CalculiX finished without warnings." },
]

/** PASS_CHECKS with the given checks in place of the passing ones of the same id. */
export const checksWith = (...over: readonly Check[]): Check[] =>
  PASS_CHECKS.map((c) => over.find((o) => o.id === c.id) ?? c)

/** The singularity check for these spots, as the server words it. */
export const singularityWarn = (spots: readonly Spot[]): Check => ({
  id: "singularity",
  status: "warn",
  message: `${spots.length} stress singularit${spots.length === 1 ? "y" : "ies"} excluded from the peak: ${spots.map((s) => `${s.region} (${formatGrowth(s.growthPct)})`).join("; ")}.`,
  value: Math.max(...spots.map((s) => s.growthPct)),
})

/** The convergence check when the trusted peak kept moving, as the server words it. */
export const convergenceWarn = (growthPct: number, at: readonly string[] = []): Check => ({
  id: "convergence",
  status: "warn",
  message: `The trusted peak stress changed ${formatPercent(growthPct)} when the mesh around the hot spots was halved (limit 5%). ${at.length > 0 ? `Not converged at ${at.join(", ")}. ` : ""}Use a finer mesh, or refine the mesh there, for a reliable number.`,
  value: growthPct,
  fix: { cmd: "mesh.set", size: "fine" },
})

/** The equilibrium check of a solution that is not in equilibrium. */
export const EQUILIBRIUM_FAIL: Check = {
  id: "equilibrium",
  status: "fail",
  message:
    "Reactions and applied loads differ by 4.2% in force and 6.13% in moment (limit 0.1%): the solution is not in equilibrium, so its stresses cannot be trusted.",
  value: 6.13,
}

/** Two singular spots: a sharp corner at a hole, and a rigid support's edge. */
export const SPOTS: readonly Spot[] = [
  {
    at: [30, 34, 8],
    region: "the edge of the middle hole on the underside of the base",
    growthPct: 38.4,
    why: "A sharp inside corner has no finite peak stress; the real value depends on the corner radius.",
    advice: "Add a fillet of at least 2 mm radius to the corner and run again.",
  },
  {
    at: [4, 20, 8],
    region: "the inside corner between the base and the upright",
    growthPct: 21.7,
    why: "A perfectly rigid support concentrates stress at its edge that a real fastener would not.",
    advice:
      "Model the fastener with a pinned support, or read the stress a short distance from the edge.",
  },
]

/** A hot spot of unknown cause: the server suggests refining the mesh there. */
export const UNKNOWN_SPOT: Spot = {
  at: [12, 4, 30],
  region: "the face where the rib meets the base",
  growthPct: 24.1,
  why: "The stress here kept rising as the mesh got finer, and the geometry does not say why.",
  advice: "Refine the mesh here and run again to see whether it settles.",
  fix: { cmd: "mesh.refine", target: { query: { near: [12, 4, 30], count: 1 } }, size: "0.975 mm" },
}

/** A target safety factor and an optional displacement limit, parsed as the study parses them. */
export const criteriaOf = (target: number | null, limit: string | null = null): StaticCriteria => ({
  targetSafetyFactor: target,
  maxDisplacement: limit === null ? null : Result.getOrThrow(parseQuantity(limit, "length")),
})

export const ALUMINIUM: MaterialProperties = materialLibrary["al-6061-t6"]
/** A printed plastic: its result carries the printed-material note. */
export const PLA: MaterialProperties = materialLibrary.pla

/** A custom material: `base` renamed, with a yield strength such as "1250 GPa", or none. */
export const customMaterial = (
  base: MaterialProperties,
  name: string,
  yieldStrength: string | null,
): MaterialProperties => ({
  ...base,
  name,
  yield:
    yieldStrength === null
      ? null
      : Result.getOrThrow(parseQuantity(yieldStrength, "pressure")).value,
})

/** A material as the snapshot carries it. */
export const studyMaterial = (
  id: string,
  m: MaterialProperties,
  createdBy: Author = MAYA,
): Material => ({
  id,
  name: m.name,
  E: m.E,
  nu: m.nu,
  density: m.density,
  yield: m.yield,
  printed: m.printed,
  createdBy,
})

/** `n` fixtures sharing the 500 N load unevenly; the components balance the applied load. */
export const reactionsFixture = (n: number): StaticSummary["reactions"] => {
  // Paired offsets (+d, −d) cancel, so the sums stay 0, 0, 500 (an odd count leaves one at 0).
  const offset = (i: number, d: number) =>
    i === n - 1 && n % 2 === 1 ? 0 : (i % 2 === 0 ? d : -d) * (1 + Math.floor(i / 2) * 0.3)
  return Array.from({ length: n }, (_, i) => {
    const fz = 500 / n + offset(i, 4.2)
    const fx = i === 0 && n === 1 ? 3e-9 : offset(i, 1.37)
    const fy = offset(i, -0.6)
    return {
      itemId: `support-${i + 1}`,
      name: `Fixed-${i + 1}`,
      force: [fx, fy, fz] as const,
      magnitude: Math.hypot(fx, fy, fz),
    }
  })
}

const UNITS = { length: "mm", force: "N", stress: "MPa" } as const
const WEAKEST = { at: [12, 20, 8] as Vec3, region: "the inside face of hole3" }
const DISPLACED = { at: [4, 20, 60] as Vec3, region: "the top of the upright" }

export interface SummaryFixtureInput {
  readonly criteria: StaticCriteria
  /** Trusted minimum safety factor; null without a yield strength or when all is singular. */
  readonly sf: number | null
  /** Trusted peak von Mises, MPa; null when every hot spot is singular. */
  readonly vonMises: number | null
  /** Largest displacement, mm. */
  readonly displacement: number
  readonly checks?: readonly Check[]
  readonly singularities?: readonly Spot[]
  readonly material?: MaterialProperties
  /** False when the peak did not converge on refinement. */
  readonly trusted?: boolean
  /** Where the part is weakest, as the summary names the place. */
  readonly weakestRegion?: string
  readonly elements?: number
  readonly reactions?: StaticSummary["reactions"]
}

/** A solved run's summary, worded by study exactly as the server words it. */
export function summaryFixture(i: SummaryFixtureInput): StaticSummary {
  const material = i.material ?? ALUMINIUM
  const checks = i.checks ?? PASS_CHECKS
  const badge = badgeOf(checks)
  const weakest: GoverningPoint = {
    at: WEAKEST.at,
    region: i.weakestRegion ?? WEAKEST.region,
    faces: ["f3" as FaceId],
  }
  const governing = i.vonMises === null ? null : weakest
  const verdict = verdictOf({
    criteria: i.criteria,
    minSf: i.sf,
    displacement: i.displacement,
    peakVonMises: i.vonMises,
    material,
  })
  const { notes, fix } = verdictNotes({ criteria: i.criteria, material })
  return {
    analysis: "static",
    status: badge !== "green" || material.printed ? "warning" : "ok",
    verdict: {
      ...verdict,
      detail: verdictDetail({
        weakest: i.vonMises === null ? null : { vonMises: i.vonMises, point: weakest },
        displacement: i.displacement,
        displacementRegion: DISPLACED.region,
        material,
      }),
      notes: [...notes],
      ...(fix === undefined ? {} : { fix }),
    },
    quality: { badge, checks: [...checks] },
    peaks: {
      governing,
      vonMises: {
        value: i.vonMises,
        unit: "MPa",
        trusted: i.vonMises !== null && (i.trusted ?? true),
        min: { value: 0.012, at: [60, 4, 2], region: "the far end of the base" },
      },
      displacement: {
        value: i.displacement,
        unit: "mm",
        at: DISPLACED.at,
        region: DISPLACED.region,
        min: { value: 0, at: [0, 0, 0], region: "the bolt holes" },
      },
      safetyFactor: { min: i.sf, target: i.criteria.targetSafetyFactor },
    },
    reactions: i.reactions ?? reactionsFixture(1),
    appliedTotal: [0, 0, -500],
    mesh: { nodes: 40_213, elements: i.elements ?? 26_001, size: 1.95 },
    singularities: [...(i.singularities ?? [])],
    limits: {
      yield: material.yield,
      maxDisplacement:
        i.criteria.maxDisplacement === null
          ? null
          : { value: i.criteria.maxDisplacement.value, text: i.criteria.maxDisplacement.text },
    },
    units: UNITS,
  }
}

/** A refused run, as the server's refusedSummary shapes it; by default a failed quality check. */
export function refusedFixture(
  o: {
    readonly headline?: string
    readonly detail?: string
    readonly notes?: readonly string[]
    readonly checks?: readonly Check[]
    readonly target?: number | null
  } = {},
): StaticSummary {
  const origin: Vec3 = [0, 0, 0]
  return {
    analysis: "static",
    status: "refused",
    verdict: {
      outcome: "refused",
      headline: o.headline ?? QUALITY_REFUSAL.headline,
      detail: o.detail ?? QUALITY_REFUSAL.detail,
      pass: VERDICT_PASS.refused,
      notes: [...(o.notes ?? QUALITY_REFUSAL.notes)],
    },
    quality: { badge: "red", checks: [...(o.checks ?? checksWith(EQUILIBRIUM_FAIL))] },
    peaks: {
      governing: null,
      vonMises: { value: null, unit: "MPa", trusted: false, min: null },
      displacement: { value: null, unit: "mm", at: origin, region: "", min: null },
      safetyFactor: { min: null, target: o.target === undefined ? 2 : o.target },
    },
    reactions: [],
    appliedTotal: [0, 0, -500],
    mesh: { nodes: 40_213, elements: 26_001, size: 1.95 },
    singularities: [],
    limits: { yield: ALUMINIUM.yield, maxDisplacement: null },
    units: UNITS,
  }
}

const ITEMS: SnapshotJson["items"] = [
  {
    id: "support-1",
    kind: "support",
    type: "fixed",
    name: null,
    label: "Fixed-1",
    sentence: "Fixed on holes.mount[*]",
    suppressed: false,
    createdBy: CLAUDE,
    faces: ["f3", "f4"],
    status: "ok",
    command: { cmd: "support.add", kind: "fixed", target: "holes.mount[*]" },
  },
  {
    id: "load-1",
    kind: "load",
    type: "force",
    name: null,
    label: "Force-1",
    sentence: "Force 500 N on face.top, −Z",
    suppressed: false,
    createdBy: MAYA,
    faces: ["f9" as FaceId],
    status: "ok",
    command: {
      cmd: "load.add",
      kind: "force",
      target: "face.top",
      value: "500 N",
      direction: "-Z",
    },
  },
]

export interface SnapshotFixtureInput {
  readonly name?: string
  readonly geometry?: SnapshotJson["geometry"]
  readonly material?: Material | null
  readonly criteria?: StaticCriteria
  /** The study type and its settings, as sent; by default a static study judged by `criteria`. */
  readonly analysis?: SnapshotJson["analysis"]
  readonly problems?: SnapshotJson["problems"]
  readonly history?: SnapshotJson["history"]
  /** The run's summary; null for a study that has not been run. */
  readonly results?: ResultSummary | null
  /** Why the results are out of date; absent when they are current. */
  readonly stale?: string
}

/** The L-bracket study with Fixed-1 and Force-1, solved or not, decoded as the app receives it. */
export function snapshotFixture(o: SnapshotFixtureInput = {}): StudySnapshot {
  const criteria = o.criteria ?? criteriaOf(2)
  const max = criteria.maxDisplacement
  return Schema.decodeUnknownSync(StudySnapshotSchema)({
    session: "gallery",
    version: 12,
    revision: 12,
    savedRevision: 12,
    name: o.name ?? "Bracket static",
    file: null,
    geometry: o.geometry ?? { status: "detached", path: "/Users/maya/parts/l-bracket.step" },
    selections: [],
    material: o.material === undefined ? studyMaterial("al-6061-t6", ALUMINIUM) : o.material,
    items: ITEMS,
    mesh: { size: "auto", lastGlobalSize: 1.95 },
    analysis: o.analysis ?? {
      type: "static",
      criteria: {
        targetSafetyFactor: criteria.targetSafetyFactor,
        maxDisplacement: max === null ? null : max.text,
      },
    },
    problems: [...(o.problems ?? [])],
    history: [...(o.history ?? [])],
    canUndo: true,
    canRedo: false,
    run: { state: "idle" },
    results:
      o.results === undefined || o.results === null
        ? null
        : {
            stale: o.stale !== undefined,
            staleReason: o.stale ?? null,
            finishedAt: "2026-12-03T11:20:00.000Z",
            summary: o.results,
            skin: null,
            fields: null,
          },
    sweepLimit: 12,
    nextLabels: {
      support: { fixed: "Fixed-1", sliding: "Roller/Slider-1", pinned: "Fixed-1" },
      load: {
        force: "Force-1",
        pressure: "Pressure-1",
        gravity: "Gravity-1",
        bearing: "Bearing-1",
        remote: "Remote-1",
      },
      refine: "Mesh Control-1",
    },
    agents: { paused: false, connected: [] },
  } satisfies SnapshotJson)
}

// ---------------------------------------------------------------------------------------------
// Other analysis types. No solver writes these yet (wave 0); the fixtures show how the app reads
// each type's summary, worded as its wave will word it.

const MESH = { nodes: 40_213, elements: 26_001, size: 1.95 } as const

const typeVerdict = (
  outcome: "holds" | "buckles",
  headline: string,
  detail: string,
): StaticSummary["verdict"] => ({
  outcome,
  headline,
  detail,
  pass: VERDICT_PASS[outcome],
  notes: [],
})

/** A frequency study: six modes, lowest first, with its own checks. */
export function modalFixture(checks: readonly Check[] = []): ModalSummary {
  const badge = badgeOf(checks)
  return {
    analysis: "modal",
    status: badge === "green" ? "ok" : "warning",
    verdict: typeVerdict(
      "holds",
      "Holds: first mode 212 Hz, above the 100 Hz minimum.",
      "Mode 1 moves the top of the upright most.",
    ),
    quality: { badge, checks: [...checks] },
    mesh: MESH,
    units: UNITS,
    modes: [212.4, 488.1, 903.6].map((frequency, i) => ({
      n: i + 1,
      frequency,
      participation: { x: 0.61 - i * 0.2, y: 0.05, z: 0.02 },
      peak: DISPLACED,
    })),
    massParticipation: { x: 0.91, y: 0.84, z: 0.88 },
    rigidModes: 0,
  }
}

/** A buckling study whose first load factor is below 1: the part buckles under its load. */
export function bucklingFixture(): BucklingSummary {
  return {
    analysis: "buckling",
    status: "ok",
    verdict: typeVerdict(
      "buckles",
      "Buckles: load factor 0.82 against a minimum of 1.5.",
      "The upright bows sideways first.",
    ),
    quality: { badge: "green", checks: [...PASS_CHECKS] },
    mesh: MESH,
    units: UNITS,
    factors: [{ n: 1, factor: 0.82, peak: DISPLACED }],
    criticalLoads: [{ itemId: "load-1", name: "Force-1", value: "410 N" }],
    preload: { vonMises: { value: 61.2, ...WEAKEST }, safetyFactor: 4.5 },
  }
}

/** A thermal study with its own checks. */
export function thermalFixture(checks: readonly Check[] = []): ThermalSummary {
  const badge = badgeOf(checks)
  return {
    analysis: "thermal",
    status: badge === "green" ? "ok" : "warning",
    verdict: typeVerdict(
      "holds",
      "Holds: temperature 84 °C, below the 120 °C maximum.",
      "Hottest at the top of the upright.",
    ),
    quality: { badge, checks: [...checks] },
    mesh: MESH,
    units: UNITS,
    temperature: {
      max: { value: 84.2, ...DISPLACED },
      min: { value: 21.3, at: [0, 0, 0], region: "the bolt holes" },
      unit: "°C",
    },
    heatFlux: { max: { value: 1820, ...WEAKEST }, unit: "W/m^2" },
    boundaries: [],
  }
}
