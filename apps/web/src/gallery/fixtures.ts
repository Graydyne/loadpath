import { Result, Schema } from "effect"
import {
  type NonlinearResult,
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
  type ThermalStressSummary,
  type ThermalSummary,
  type TransientThermalSummary,
  type StudySnapshot,
  type Vec3,
  type FaceId,
  type RunInfo,
  VersionSchema,
  LOAD_KINDS,
  SUPPORT_KINDS,
  type Motion,
  NO_MOTION,
  smallMotion,
} from "@loadpath/contracts"
import {
  QUALITY_REFUSAL,
  LOAD_STUDY,
  SUPPORT_STUDY,
  VERDICT_PASS,
  badgeOf,
  verdictDetail,
  verdictNotes,
  verdictOf,
  refusedVerdict,
  safetyFactorOf,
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

/** "Force-1" for every kind: what the next item of each kind is called in an empty study. */
const labelsOf = <K extends string>(
  kinds: readonly K[],
  table: { readonly [P in K]: { readonly label: string } },
): Record<K, string> =>
  Object.fromEntries(kinds.map((k) => [k, `${table[k].label}-1`])) as Record<K, string>

export type Check = ResultSummary["quality"]["checks"][number]
export type Spot = StaticSummary["singularities"][number]
type SnapshotJson = typeof StudySnapshotSchema.Encoded
type Material = NonNullable<SnapshotJson["material"]>

export const MAYA: Author = { kind: "human", name: "Maya Chen" }
export const CLAUDE: Author = { kind: "agent", name: "Claude" }

/** Every quality check passing, in the server's words. */
const PASS_CHECKS: readonly Check[] = [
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
    stress: { first: 118, refined: 163.3 },
    why: "A sharp inside corner has no finite peak stress; the real value depends on the corner radius.",
    advice: "Add a fillet of at least 2 mm radius to the corner and run again.",
  },
  {
    at: [4, 20, 8],
    region: "the edge of the fixed support on the left hole in the base",
    growthPct: 21.7,
    stress: { first: 96.2, refined: 117.1 },
    why: "The peak sits where the fixed support's rigid hold meets the free surface: it is set by how the part is held, not by the part, and refining won't settle it.",
    advice:
      "Hold the clamped mating face instead (a fixed or sliding support on the face the part is clamped against), or read the stress away from the hold.",
  },
]

/** A target safety factor and an optional displacement limit, parsed as the study parses them. */
export const criteriaOf = (target: number | null, limit: string | null = null): StaticCriteria => ({
  targetSafetyFactor: target,
  maxDisplacement: limit === null ? null : Result.getOrThrow(parseQuantity(limit, "length")),
  noSeparation: null,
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
const RUN: RunInfo = {
  toolchain: {
    loadpath: VersionSchema.make("0.0.0"),
    ccx: VersionSchema.make("2.24"),
    linearSolver: "pastix",
    gmsh: VersionSchema.make("4.15.2"),
    occ: VersionSchema.make("8.0.2"),
    elementType: "C3D10",
    meshSize: 1.95,
  },
  change: null,
}
const WEAKEST = { at: [12, 20, 8] as Vec3, region: "the bore of the right hole in the base" }
const DISPLACED = { at: [4, 20, 60] as Vec3, region: "the top of the upright" }

export interface SummaryFixtureInput {
  readonly criteria: StaticCriteria
  /** The share of the trusted volume below the target, 0 to 1; 0 when omitted. */
  readonly belowTarget?: number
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
  /** A nonlinear run's own block (plasticity, unloading); absent on a linear run. */
  readonly nonlinear?: NonlinearResult
}

/** What the verdict reads of a fixture's plastic run, as the server builds it. */
const plasticVerdict = (n: NonlinearResult | undefined) => {
  const p = n?.plasticStrain ?? null
  return p === null
    ? null
    : {
        peak: p.peak === null ? null : { value: p.peak.value, region: p.peak.region },
        limit: p.limit,
        permanentSet: n?.unloaded?.permanentSet.value ?? null,
      }
}

/**
 * The trusted minimum safety factor, as the server derives it: yield / trusted peak von Mises.
 * Null without a yield strength or when every hot spot is singular. Fixtures give only the
 * stress, so the pair cannot drift when a library yield strength changes.
 */
const fixtureSafetyFactor = (material: MaterialProperties, vonMises: number | null) =>
  material.yield === null || vonMises === null ? null : safetyFactorOf(material.yield, vonMises)

/** The example bracket's bounding-box diagonal, mm. */
const PART_SIZE = 78

/** A solved run's summary, worded by study exactly as the server words it. */
export function summaryFixture(i: SummaryFixtureInput): StaticSummary {
  const material = i.material ?? ALUMINIUM
  const sf = fixtureSafetyFactor(material, i.vonMises)
  const checks = i.checks ?? PASS_CHECKS
  const badge = badgeOf(checks)
  const weakest: GoverningPoint = {
    at: WEAKEST.at,
    region: i.weakestRegion ?? WEAKEST.region,
    faces: ["f3" as FaceId],
  }
  const governing = i.vonMises === null ? null : weakest
  const plastic = plasticVerdict(i.nonlinear)
  const verdict = verdictOf({
    criteria: i.criteria,
    minSf: sf,
    displacement: i.displacement,
    motion: smallMotion(i.displacement, PART_SIZE),
    peakVonMises: i.vonMises,
    material,
    ...(plastic === null ? {} : { plastic }),
  })
  const { notes, fix } = verdictNotes({
    criteria: i.criteria,
    material,
    plastic: plastic !== null,
  })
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
      safetyFactor: {
        min: sf,
        target: i.criteria.targetSafetyFactor,
        belowTarget: sf === null ? null : (i.belowTarget ?? 0),
      },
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
    run: RUN,
    ...(i.nonlinear === undefined ? {} : { nonlinear: i.nonlinear }),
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
    verdict: refusedVerdict(
      o.headline ?? QUALITY_REFUSAL.headline,
      o.detail ?? QUALITY_REFUSAL.detail,
      o.notes ?? QUALITY_REFUSAL.notes,
    ),
    quality: { badge: "red", checks: [...(o.checks ?? checksWith(EQUILIBRIUM_FAIL))] },
    peaks: {
      governing: null,
      vonMises: { value: null, unit: "MPa", trusted: false, min: null },
      displacement: { value: null, unit: "mm", at: origin, region: "", min: null },
      safetyFactor: { min: null, target: o.target === undefined ? 2 : o.target, belowTarget: null },
    },
    reactions: [],
    appliedTotal: [0, 0, -500],
    mesh: { nodes: 40_213, elements: 26_001, size: 1.95 },
    singularities: [],
    limits: { yield: ALUMINIUM.yield, maxDisplacement: null },
    run: RUN,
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
    plain: "Fixed support on the 2 mount holes",
    suppressed: false,
    createdBy: CLAUDE,
    faces: ["f3", "f4"],
    status: "ok",
    review: null,
    command: { cmd: "support.add", kind: "fixed", target: "holes.mount[*]" },
  },
  {
    id: "load-1",
    kind: "load",
    type: "force",
    name: null,
    label: "Force-1",
    sentence: "Force 500 N on face.top, −Z",
    plain: "Force 500 N on the top of the base, −Z",
    suppressed: false,
    createdBy: MAYA,
    faces: ["f9" as FaceId],
    status: "ok",
    review: null,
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
  /** Review notes, as the session reports them; none by default. */
  readonly markups?: SnapshotJson["markups"]
  /** An agent's proposal, as the session reports it; none by default. */
  readonly proposal?: SnapshotJson["proposal"]
  /** The company standards in force; absent: none found. */
  readonly standards?: SnapshotJson["standards"]
  /** The mesh mesh.generate made; none by default. */
  readonly generatedMesh?: SnapshotJson["mesh"]["generated"]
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
    mesh: { size: "auto", lastGlobalSize: 1.95, generated: o.generatedMesh ?? null },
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
    // Undo names the newest change, as the session's snapshot does.
    undoNext: (o.history ?? []).slice(-1),
    redoNext: null,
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
      support: labelsOf(SUPPORT_KINDS, SUPPORT_STUDY),
      load: labelsOf(LOAD_KINDS, LOAD_STUDY),
      refine: "Mesh Control-1",
    },
    agents: { paused: false, connected: [] },
    agentFolders: { read: null, write: [], studyFolder: true, home: null },
    markups: [...(o.markups ?? [])],
    proposal: o.proposal ?? null,
    connections: [],
    standards: o.standards ?? { inForce: { state: "none" }, changed: null },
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
  motion: Motion = NO_MOTION,
): StaticSummary["verdict"] => ({
  outcome,
  headline,
  detail,
  pass: VERDICT_PASS[outcome],
  motion,
  missed: [],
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
    run: RUN,
    units: UNITS,
    modes: [212.4, 488.1, 903.6].map((frequency, i) => ({
      n: i + 1,
      frequency,
      participation: { x: 0.61 - i * 0.2, y: 0.05, z: 0.02 },
      peak: DISPLACED,
      motion: "the top of the upright moving along X",
      pairedWith: null,
    })),
    massParticipation: { x: 0.91, y: 0.84, z: 0.88 },
    rigidModes: { count: 0, motions: "" },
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
      smallMotion(0.4, PART_SIZE),
    ),
    quality: { badge: "green", checks: [...PASS_CHECKS] },
    mesh: MESH,
    run: RUN,
    units: UNITS,
    factors: [
      { n: 1, factor: 0.82, peak: DISPLACED, motion: "the top of the upright moving along Y" },
    ],
    reversed: [],
    criticalLoads: [{ itemId: "load-1", name: "Force-1", value: "410 N" }],
    preload: {
      vonMises: { value: 61.2, ...WEAKEST },
      safetyFactor: fixtureSafetyFactor(ALUMINIUM, 61.2),
    },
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
      "Holds: the hottest point is 84 °C, under the 120 °C limit.",
      "Hottest at the top of the upright. 12.0 W in; 12.0 W leaves by convection.",
    ),
    quality: { badge, checks: [...checks] },
    mesh: MESH,
    run: RUN,
    units: UNITS,
    temperature: {
      max: { value: 84.2, ...DISPLACED },
      min: { value: 21.3, at: [0, 0, 0], region: "the bolt holes" },
      unit: "°C",
    },
    heatFlux: { max: { value: 1820, ...WEAKEST }, unit: "W/m^2" },
    boundaries: [
      { itemId: "thermal-1", name: "Heat Power-1", kind: "heatPower", heat: 12 },
      { itemId: "thermal-2", name: "Convection-2", kind: "convection", heat: -11.999 },
    ],
    balance: { in: 12, out: 11.999, residualPct: 0.008 },
    convergence: { first: 84.0, refined: 84.2, risePct: 0.3, heatPct: 0.01 },
  }
}

/** A transient run: heating for 10 minutes, the hottest point passing the limit at 6 min 40 s. */
export function transientFixture(checks: readonly Check[] = []): TransientThermalSummary {
  const badge = badgeOf(checks)
  const history = Array.from({ length: 21 }, (_, i) => {
    const time = i * 30
    const rise = 1 - Math.exp(-time / 240)
    return { time, max: 20 + 52 * rise, min: 20 + 18 * rise * rise }
  })
  return {
    analysis: "transientThermal",
    status: badge === "green" ? "ok" : "warning",
    verdict: {
      outcome: "fails",
      headline:
        "Fails: reaches 60 °C after 6 min 40 s at the top of the upright, and 72 °C by 10 min.",
      detail: "Hottest at the top of the upright.",
      pass: false,
      motion: NO_MOTION,
      missed: ["maxTemperature"],
      notes: [],
    },
    quality: { badge, checks: [...checks] },
    mesh: MESH,
    run: RUN,
    units: UNITS,
    duration: 600,
    temperature: {
      max: { value: 71.9, ...DISPLACED },
      min: { value: 20, at: [0, 0, 0], region: "the bolt holes" },
      unit: "°C",
      time: 600,
    },
    history,
    firstExceeds: { time: 400, ...DISPLACED },
    settled: { max: 73.4, fraction: 0.97 },
    timeConstant: 240,
    boundaries: [
      { itemId: "thermal-1", name: "Heat Power-1", kind: "heatPower", heat: 15 },
      { itemId: "thermal-2", name: "Convection-2", kind: "convection", heat: -10.6 },
    ],
    energy: { stored: 3100, in: 9000, out: 5880, residualPct: 0.2 },
    timeStep: { halved: 71.8, changePct: 0.2 },
  }
}

/** Thermal stress: a static solve under the heat solve's temperatures, stress-free at 20 °C. */
export function thermalStressFixture(checks: readonly Check[] = []): ThermalStressSummary {
  const stat = summaryFixture({ criteria: criteriaOf(2), vonMises: 96.4, displacement: 0.083 })
  const heat = thermalFixture(checks)
  return {
    analysis: "thermalStress",
    status: stat.status,
    verdict: stat.verdict,
    quality: stat.quality,
    mesh: stat.mesh,
    run: stat.run,
    units: stat.units,
    static: {
      peaks: stat.peaks,
      reactions: stat.reactions,
      appliedTotal: stat.appliedTotal,
      singularities: stat.singularities,
      limits: stat.limits,
    },
    temperature: heat.temperature,
    referenceTemperature: 20,
    heat: {
      temperature: heat.temperature,
      heatFlux: heat.heatFlux,
      boundaries: heat.boundaries,
      balance: heat.balance,
      convergence: heat.convergence,
    },
  }
}
// ---------------------------------------------------------------------------------------------
// Review notes: one per place a note can be in, and one per decision, worded as the session
// words them (packages/study/src/markup-anchor.ts).

type MarkupJson = SnapshotJson["markups"][number]

const note = (
  n: number,
  author: Author,
  text: string,
  anchor: MarkupJson["anchor"],
  more: Partial<Pick<MarkupJson, "state" | "replies">> = {},
): MarkupJson => ({
  id: `note-${n}`,
  text,
  author,
  at: `2026-12-03T11:${String(20 + n).padStart(2, "0")}:00.000Z`,
  state: more.state ?? { status: "open" },
  replies: more.replies ?? [],
  anchor,
})

const RUN_AT = "2026-12-03T11:20:00.000Z"
const RIGHT_HOLE = "the right hole in the base"

export const NOTES = {
  anchored: note(1, MAYA, "Is the edge distance enough here?", {
    on: "part",
    status: "anchored",
    was: RIGHT_HOLE,
    place: RIGHT_HOLE,
    at: [70, 10, 4],
  }),
  moved: note(2, CLAUDE, "Bolt preload is not modelled at this hole.", {
    on: "part",
    status: "moved",
    was: "the hole at (60, 10, 4)",
    place: "the hole at (40, 10, 4)",
    at: [40, 10, 4],
  }),
  waiting: note(3, MAYA, "Fillet radius from the drawing?", {
    on: "part",
    status: "waiting",
    was: "the inside corner of the bend",
    place: "the inside corner of the bend",
    at: [4, 10, 4],
  }),
  gone: note(4, CLAUDE, "Fixed-1 here is stiffer than the real bolt.", {
    on: "item",
    item: "support-1",
    status: "gone",
    was: "Fixed-1 on the mount holes",
  }),
  stale: note(5, MAYA, "Peak looks singular; check with a finer mesh.", {
    on: "result",
    spot: "weakest",
    run: RUN_AT,
    status: "stale",
    was: "the weakest spot, the inside corner of the bend",
    place: "the inside corner of the bend",
    at: [4, 10, 4],
  }),
  resultAnchored: note(6, CLAUDE, "Safety factor 1.4 here, under the target of 2.", {
    on: "result",
    spot: "weakest",
    run: RUN_AT,
    status: "anchored",
    was: "the weakest spot, the inside corner of the bend",
    place: "the inside corner of the bend",
    at: [4, 10, 4],
  }),
} as const satisfies Record<string, MarkupJson>

export const DECIDED_NOTES = {
  replied: note(1, MAYA, "Is the edge distance enough here?", NOTES.anchored.anchor, {
    replies: [
      { author: CLAUDE, at: "2026-12-03T11:30:00.000Z", text: "It is 2.3 hole diameters." },
    ],
  }),
  resolved: note(2, CLAUDE, "Bolt preload is not modelled at this hole.", NOTES.moved.anchor, {
    state: { status: "resolved", by: MAYA, at: "2026-12-03T11:40:00.000Z" },
  }),
  rejected: note(3, CLAUDE, "Fixed-1 here is stiffer than the real bolt.", NOTES.gone.anchor, {
    state: {
      status: "rejected",
      by: MAYA,
      at: "2026-12-03T11:41:00.000Z",
      reason: "The bolt is preloaded, so fixed is right.",
    },
  }),
} as const satisfies Record<string, MarkupJson>
