import { existsSync, readdirSync } from "node:fs"
import { mkdir, rm } from "node:fs/promises"
import { join } from "node:path"
import {
  type ListField,
  type ResultSummary,
  type ResultsListed,
  type StaticSummary,
  type SummaryTable,
  type ToolchainStamp,
  matchSummary,
  staticSummaryOf,
} from "@loadpath/contracts"
import { ANALYSIS_KIND } from "@loadpath/study"
import { Result } from "effect"
import { evaluateReference } from "./formulas.ts"
import { type PointProbe, type Session, createSession, resolveTools } from "@loadpath/server"
import { answeredSummary } from "./study-answer.ts"
import type { FrozenTools } from "./frozen.ts"
import type {
  Along,
  Check,
  Field,
  Metric,
  PeakCheck,
  PointCheck,
  QuantityKind,
  SupportedCase,
  Vec3,
} from "./cases.ts"

/*
 * Runs one case at one mesh size through the product: a fresh session, the case's command script,
 * mesh.set, study.run, then results.summary, results.probe and results.list. Nothing here touches the mesher or
 * solver adapters directly, so the benchmark checks what a user (or agent) gets.
 */

/** The native tools, resolved once for every case this process runs. */
const TOOLS = resolveTools()

export const BENCH_AUTHOR = { kind: "agent", name: "loadpath-bench" } as const

export interface CheckResult {
  readonly id: string
  readonly quantity: string
  readonly kind: QuantityKind
  readonly reference: number
  readonly computed: number | null
  /** Signed relative error (computed − reference) / |reference|. */
  readonly error: number | null
  readonly tolerance: number
  readonly pass: boolean
  readonly note: string | null
  /** A check along a path: each point's value, in path order (`computed` is the worst point's). */
  readonly points?: readonly number[]
}

/**
 * The quantities a run freezes and is held to: each check's value, but each point of a check
 * along a path, never its worst point's value, which jumps when nearly tied errors swap places.
 */
export const frozenQuantities = (
  checks: readonly CheckResult[],
): { readonly check: string; readonly value: number | null }[] =>
  checks.flatMap((c) =>
    c.points === undefined
      ? [{ check: c.id, value: c.computed }]
      : c.points.map((value, i) => ({ check: `${c.id}@${i + 1}`, value })),
  )

type CheckStatus = "pass" | "warn" | "fail" | "missing"

export interface MeshRun {
  readonly meshSize: string
  /** Null when the run produced a summary; otherwise the command that failed and why. */
  readonly failure: { readonly code: string; readonly message: string } | null
  readonly status: ResultSummary["status"] | null
  readonly headline: string | null
  /** Null for a study type without a static solve to balance (a frequency study). */
  readonly equilibrium: { readonly status: CheckStatus; readonly value: number | null } | null
  readonly mesh: { readonly nodes: number; readonly elements: number; readonly size: number } | null
  readonly checks: readonly CheckResult[]
  /** The error estimate at the case's errorProbe point; null without one or when the probe failed. */
  readonly errorProbe: number | null
  /** The solver build and mesher behind the numbers; null when the run failed. */
  readonly tools: FrozenTools | null
  readonly seconds: number
}

export interface RunContext {
  readonly session: Session
  readonly scratchDir: string
  readonly summary: StaticSummary | null
}

const dot = (a: Vec3, b: readonly number[]): number =>
  a[0] * (b[0] ?? 0) + a[1] * (b[1] ?? 0) + a[2] * (b[2] ?? 0)

const unit = (v: Vec3): Vec3 => {
  const n = Math.hypot(...v)
  return [v[0] / n, v[1] / n, v[2] / n]
}

const readField = (probe: PointProbe, field: Field): number => {
  if (typeof field !== "string")
    return dot(unit("approach" in field ? field.approach : field.displacement), probe.displacement)
  switch (field) {
    case "principalMax":
      return Math.max(...probe.principal)
    case "principalMin":
      return Math.min(...probe.principal)
    case "vonMises":
      return probe.vonMises
    case "temperature":
      // A heat study's probe carries the temperature there; NaN fails the check, with its note.
      return "temperature" in probe && typeof probe.temperature === "number"
        ? probe.temperature
        : NaN
  }
}

export const relativeError = (computed: number, reference: number): number =>
  (computed - reference) / Math.abs(reference)

/** The list columns a field reads: one stress, or the three displacement components; null: none. */
const listFields = (field: Field): [ListField, ...ListField[]] | null =>
  field === "temperature"
    ? null
    : typeof field === "string"
      ? [field]
      : ["displacementX", "displacementY", "displacementZ"]

/** Distance of `p` from the line through the origin along `axis`. */
const radiusOf = (p: Vec3, axis: Vec3): number => {
  const a = unit(axis)
  const along = dot(p, a)
  return Math.hypot(p[0] - along * a[0], p[1] - along * a[1], p[2] - along * a[2])
}

/**
 * A check along a path: one results.list from `at` to `along.to`, each point against the formula
 * with its own radius. The result is the worst point's, so the check holds across the section.
 */
const evaluateAlong = async (
  session: Session,
  check: PointCheck,
  along: Along,
  base: Omit<CheckResult, "computed" | "error" | "pass" | "note">,
): Promise<CheckResult> => {
  const missing = (note: string): CheckResult => ({
    ...base,
    computed: null,
    error: null,
    pass: false,
    note,
  })
  const fields = listFields(check.field)
  if (fields === null)
    return missing("results.list has no column for this field: check it at a point")
  const result = await session.execute(
    {
      cmd: "results.list",
      path: { from: check.at, to: along.to, points: along.points },
      fields,
    },
    BENCH_AUTHOR,
  )
  if (!result.ok) return missing(`${result.error.code}: ${result.error.message}`)
  const listed = result.value as ResultsListed
  if (listed.format !== "json") return missing("results.list answered CSV, not rows")
  let worst: { computed: number; reference: number; error: number; r: number } | null = null
  let untrusted = 0
  const points: number[] = []
  for (const row of listed.rows) {
    const at: Vec3 = [Number(row[1]), Number(row[2]), Number(row[3])]
    const values = row.slice(4, -1).map(Number)
    if (row.at(-1) !== true) untrusted++
    const computed =
      typeof check.field === "string"
        ? (values[0] ?? NaN)
        : dot(unit("approach" in check.field ? check.field.approach : check.field.displacement), [
            values[0] ?? 0,
            values[1] ?? 0,
            values[2] ?? 0,
          ])
    points.push(computed)
    const r = radiusOf(at, along.radius.axis)
    const reference = evaluateReference({
      formula: check.reference.formula,
      args: { ...check.reference.args, [along.radius.arg]: r },
    })
    if (Result.isFailure(reference)) return missing(reference.failure)
    const error = relativeError(computed, reference.success.value)
    if (worst === null || !(Math.abs(error) <= Math.abs(worst.error)))
      worst = { computed, reference: reference.success.value, error, r }
  }
  if (worst === null) return missing("results.list returned no rows")
  const notes = [
    `worst of ${listed.count} points along the path, at ${along.radius.arg} = ${worst.r.toFixed(2)} mm`,
    ...listed.notes,
    ...(untrusted === 0 ? [] : [`${untrusted} points inside an excluded singular region`]),
  ]
  return {
    ...base,
    reference: worst.reference,
    computed: worst.computed,
    error: worst.error,
    pass: untrusted === 0 && Math.abs(worst.error) <= check.tolerance,
    note: notes.join("; "),
    points,
  }
}

/**
 * The peak of a stress over some faces: one results.list over their nodes, the largest value (the
 * most negative for principalMin) among the trusted ones.
 */
const evaluatePeak = async (
  session: Session,
  check: PeakCheck,
  base: Omit<CheckResult, "computed" | "error" | "pass" | "note">,
): Promise<CheckResult> => {
  const missing = (note: string): CheckResult => ({
    ...base,
    computed: null,
    error: null,
    pass: false,
    note,
  })
  const result = await session.execute(
    { cmd: "results.list", target: check.over, fields: [check.field] },
    BENCH_AUTHOR,
  )
  if (!result.ok) return missing(`${result.error.code}: ${result.error.message}`)
  const listed = result.value as ResultsListed
  if (listed.format !== "json") return missing("results.list answered CSV, not rows")
  const column = listed.columns.findIndex((c) => c.key === check.field)
  if (column < 0) return missing(`results.list has no ${check.field} column`)
  const trusted = listed.rows.filter((row) => row.at(-1) === true).map((row) => Number(row[column]))
  if (trusted.length === 0) return missing("no trusted node on those faces")
  const computed = check.field === "principalMin" ? Math.min(...trusted) : Math.max(...trusted)
  const error = relativeError(computed, check.reference.value)
  const untrusted = listed.count - trusted.length
  const notes = [
    `peak of ${trusted.length} nodes`,
    ...(untrusted === 0 ? [] : [`${untrusted} nodes inside an excluded singular region left out`]),
  ]
  return {
    ...base,
    computed,
    error,
    pass: Math.abs(error) <= check.tolerance,
    note: notes.join("; "),
  }
}

/** Each study type's whole-part numbers, as results.summary reports them. */
const NO_METRICS = {
  f1: null,
  bf: null,
  reaction: null,
  contactNormal: null,
  contactShear: null,
  contactArea: null,
  contactPeakPressure: null,
  patchPeakPressure: null,
  tmax: null,
  tmin: null,
  heatIn: null,
  tmaxAt: null,
  trusted: null,
  refused: null,
  contactOpen: null,
  freeOverlap: null,
  life: null,
  fatigueFactor: null,
  damage: null,
  jointSeparated: null,
  jointClosed: null,
  verdictFails: null,
  verdictUnchecked: null,
  loadReached: null,
  plasticStrainPeak: null,
  permanentSet: null,
  rotationFlagged: null,
  verdictYieldsLocally: null,
} as const

/** A heat solve's whole-part numbers: its temperature range and the heat in. */
const heatMetrics = (
  s: { readonly status: string },
  temperature: {
    readonly max: { readonly value: number }
    readonly min: { readonly value: number }
  },
  heatIn: number | null,
): { readonly [M in Metric]: number | null } => {
  const refused = s.status === "refused"
  return refused
    ? { ...NO_METRICS, trusted: 0, refused: 1 }
    : {
        ...NO_METRICS,
        trusted: 1,
        refused: 0,
        tmax: temperature.max.value,
        tmin: temperature.min.value,
        heatIn,
      }
}

/**
 * A transient's hottest point at `time`, linear between its solved instants (the history starts
 * at its first increment, so before it the start temperature is not known here: null).
 */
const historyAt = (
  rows: readonly { readonly time: number; readonly max: number }[],
  time: number,
): number | null => {
  for (let i = 1; i < rows.length; i++) {
    const [a, b] = [rows[i - 1], rows[i]]
    if (a === undefined || b === undefined) continue
    if (time >= a.time && time <= b.time)
      return b.time === a.time
        ? b.max
        : a.max + ((b.max - a.max) * (time - a.time)) / (b.time - a.time)
  }
  return null
}

const HISTORY: SummaryTable<readonly { readonly time: number; readonly max: number }[] | null> = {
  static: () => null,
  modal: () => null,
  buckling: () => null,
  thermal: () => null,
  thermalStress: () => null,
  transientThermal: (s) => s.history,
  fatigue: () => null,
}

/** A check's error: a share of the case's temperature span when it has one, else relative. */
const errorOf = (check: Check, computed: number): number =>
  check.span === undefined
    ? relativeError(computed, check.reference.value)
    : (computed - check.reference.value) / check.span

/** A static summary's whole-part numbers, contact pairs summed; a refused run says only that. */
const staticMetrics = (s: StaticSummary): { readonly [M in Metric]: number | null } => {
  const refused = s.status === "refused"
  const outcome = {
    trusted: refused ? 0 : 1,
    refused: refused ? 1 : 0,
    verdictFails: s.verdict.pass === false ? 1 : 0,
    verdictUnchecked: s.verdict.outcome === "unchecked" ? 1 : 0,
    verdictYieldsLocally: s.verdict.outcome === "yieldsLocally" ? 1 : 0,
    // How far a nonlinear solve's load got: also, and mostly, on a refused run.
    loadReached: s.nonlinear?.reached ?? null,
  }
  if (refused) return { ...NO_METRICS, ...outcome }
  const pairs = (s.interfaces ?? []).flatMap((i) => (i.contact === undefined ? [] : [i.contact]))
  const sum = (f: (p: (typeof pairs)[number]) => number) =>
    pairs.length === 0 ? null : pairs.reduce((t, p) => t + f(p), 0)
  const peak = pairs.length === 0 ? null : Math.max(...pairs.map((p) => p.peakPressure?.value ?? 0))
  return {
    ...NO_METRICS,
    ...outcome,
    reaction: totalReaction(s.reactions),
    contactNormal: sum((p) => p.normalForce),
    contactShear: sum((p) => p.shearForce),
    contactArea: sum((p) => p.area),
    contactPeakPressure: peak,
    patchPeakPressure: peak,
    contactOpen: pairs.length === 0 ? null : pairs.some((p) => p.state === "open") ? 1 : 0,
    freeOverlap: (s.interfaces ?? []).some((i) => i.overlap !== null) ? 1 : 0,
    plasticStrainPeak:
      s.nonlinear?.plasticStrain === undefined || s.nonlinear.plasticStrain === null
        ? null
        : (s.nonlinear.plasticStrain.peak?.value ?? 0),
    permanentSet: s.nonlinear?.unloaded?.permanentSet.value ?? null,
    rotationFlagged: s.largeRotation === undefined ? 0 : 1,
    ...(s.joints === undefined
      ? {}
      : {
          jointSeparated: s.joints.some((j) => j.state === "separated") ? 1 : 0,
          jointClosed: s.joints.every((j) => j.state !== "separated") ? 1 : 0,
        }),
  }
}

/** The magnitude of the supports' total force, N: equal to the applied resultant in equilibrium. */
const totalReaction = (reactions: readonly { readonly force: readonly number[] }[]): number => {
  const sum = [0, 1, 2].map((k) => reactions.reduce((s, r) => s + (r.force[k] ?? 0), 0))
  return Math.hypot(...sum)
}

const METRICS: SummaryTable<{ readonly [M in Metric]: number | null }> = {
  static: staticMetrics,
  modal: (s) => ({ ...NO_METRICS, f1: s.modes[0]?.frequency ?? null }),
  buckling: (s) => ({ ...NO_METRICS, bf: s.factors[0]?.factor ?? null }),
  thermal: (s) => heatMetrics(s, s.temperature, s.balance.in),
  thermalStress: (s) => heatMetrics(s, s.temperature, s.heat?.balance.in ?? null),
  transientThermal: (s) => heatMetrics(s, s.temperature, null),
  fatigue: (s) => ({
    ...NO_METRICS,
    trusted: s.status === "refused" ? 0 : 1,
    refused: s.status === "refused" ? 1 : 0,
    life: s.life.cycles,
    fatigueFactor: s.safetyFactor,
    damage: s.damage,
  }),
}

const evaluateCheck = async (
  session: Session,
  check: Check,
  summary: ResultSummary,
): Promise<CheckResult> => {
  const base = {
    id: check.id,
    quantity: check.quantity,
    kind: check.kind,
    reference: check.reference.value,
    tolerance: check.tolerance,
  }
  if (typeof check.field === "object" && "connector" in check.field) {
    const { connector, value } = check.field
    const s = staticSummaryOf(summary)
    const row = s?.connectors?.find((r) => r.name === connector)
    const joint = s?.joints?.find((j) => j.bolt === connector)
    const computed =
      row === undefined
        ? null
        : value === "stress"
          ? (row.bolt?.stress ?? null)
          : value === "groupAxial"
            ? row.axial
            : value === "preloadReached"
              ? (row.bolt?.preload?.reached ?? null)
              : value === "clampTightened"
                ? (joint?.clamp?.tightened ?? null)
                : value === "clampLoaded"
                  ? (joint?.clamp?.loaded ?? null)
                  : value === "boltMinusClamp"
                    ? joint?.clamp === undefined || joint.clamp === null
                      ? null
                      : row.axial - joint.clamp.loaded
                    : value === "jointConstant"
                      ? (joint?.jointConstant ?? null)
                      : row[value]
    if (computed === null)
      return {
        ...base,
        computed: null,
        error: null,
        pass: false,
        note: `results.summary has no ${value} for a connector named ${connector}`,
      }
    const error = relativeError(computed, check.reference.value)
    return { ...base, computed, error, pass: Math.abs(error) <= check.tolerance, note: null }
  }
  if ("over" in check) return evaluatePeak(session, check, base)
  if (!("at" in check)) {
    const { metric, time } = check.field
    const history = matchSummary(summary, HISTORY)
    const computed =
      metric === "tmaxAt"
        ? history === null || time === undefined
          ? null
          : historyAt(history, time)
        : matchSummary(summary, METRICS)[metric]
    if (computed === null)
      return {
        ...base,
        computed: null,
        error: null,
        pass: false,
        note: `results.summary of a ${summary.analysis} study has no ${check.field.metric}`,
      }
    const error = errorOf(check, computed)
    return { ...base, computed, error, pass: Math.abs(error) <= check.tolerance, note: null }
  }
  if (check.along !== undefined) return evaluateAlong(session, check, check.along, base)
  const result = await session.execute({ cmd: "results.probe", at: check.at }, BENCH_AUTHOR)
  if (!result.ok) {
    return {
      ...base,
      computed: null,
      error: null,
      pass: false,
      note: `${result.error.code}: ${result.error.message}`,
    }
  }
  const probe = result.value as PointProbe
  const computed = readField(probe, check.field)
  const error = errorOf(check, computed)
  const notes = [
    probe.method === "nearest-node"
      ? `probe point outside the mesh, nearest node ${probe.distance?.toFixed(3)} mm away`
      : null,
    probe.trusted ? null : "probe point is inside an excluded singular region",
  ].filter((n) => n !== null)
  return {
    ...base,
    computed,
    error,
    pass: probe.trusted && Math.abs(error) <= check.tolerance,
    note: notes.length === 0 ? null : notes.join("; "),
  }
}

/** The error estimate at the case's probe point, or the summary's whole-part peak. */
const readErrorProbe = async (
  session: Session,
  probe: SupportedCase["errorProbe"],
  summary: StaticSummary | null,
): Promise<number | null> => {
  if (probe === null || summary === null) return null
  if (probe.at === "peak") return summary.peaks.error?.value ?? null
  const result = await session.execute({ cmd: "results.probe", at: probe.at }, BENCH_AUTHOR)
  return result.ok ? (result.value as PointProbe).error : null
}

/** The parts of a run's toolchain stamp that can move a number on one machine. */
export const toolsOf = (t: ToolchainStamp): FrozenTools => ({
  ccx: t.ccx,
  linearSolver: t.linearSolver,
  gmsh: t.gmsh,
  occ: t.occ,
})

export const meshSlug = (size: string): string => size.replace(/\s*mm$/, "mm").replace(".", "p")

/**
 * Run `bench` at `meshSize`. The session's scratch files (meshes, the CalculiX deck) go to
 * `scratchDir`, which is emptied first. `after` runs while the session is still open, so callers
 * can ask further questions of the same results (the tier 3 cross-check does).
 */
export const runCase = async <A = undefined>(
  bench: SupportedCase,
  meshSize: string,
  scratchDir: string,
  after?: (context: RunContext) => Promise<A>,
): Promise<{ run: MeshRun; extra: A | undefined }> => {
  const started = performance.now()
  await rm(scratchDir, { recursive: true, force: true })
  await mkdir(scratchDir, { recursive: true })
  const session = createSession({ workDir: bench.dir, scratchDir, tools: TOOLS })
  const seconds = () => (performance.now() - started) / 1000
  const failed = (code: string, message: string): { run: MeshRun; extra: undefined } => ({
    run: {
      meshSize,
      failure: { code, message },
      status: null,
      headline: null,
      equilibrium: null,
      mesh: null,
      checks: [],
      errorProbe: null,
      tools: null,
      seconds: seconds(),
    },
    extra: undefined,
  })

  const steps = [
    ...bench.script.map((s) => ({ json: s.json, cmd: s.command.cmd })),
    { json: { cmd: "mesh.set", size: meshSize }, cmd: "mesh.set" },
  ]
  for (const step of steps) {
    const result = await session.execute(step.json, BENCH_AUTHOR)
    if (!result.ok) {
      return failed(result.error.code, `${step.cmd}: ${result.error.message} ${result.error.fix}`)
    }
  }
  const ran = await session.execute({ cmd: "study.run" }, BENCH_AUTHOR)
  if (!ran.ok) return failed(ran.error.code, `study.run: ${ran.error.message} ${ran.error.fix}`)
  const answered = answeredSummary(ran.value)
  if (!answered.ok) return failed("UnexpectedAnswer", answered.failure)
  const { summary } = answered
  const statics = staticSummaryOf(summary)
  // Reactions against loads for a study that solves stress, heat in against heat out for one
  // that solves heat alone: the balance a case must pass beside its quantities.
  const kindChecks = ANALYSIS_KIND[summary.analysis].checks
  const balanceId = kindChecks.includes("equilibrium") ? "equilibrium" : "heatBalance"
  const balances = kindChecks.includes(balanceId)
  const equilibrium = summary.quality.checks.find((c) => c.id === balanceId)
  const checks: CheckResult[] = []
  for (const check of bench.checks) checks.push(await evaluateCheck(session, check, summary))
  const errorProbe = await readErrorProbe(session, bench.errorProbe, statics)
  const extra =
    after === undefined ? undefined : await after({ session, scratchDir, summary: statics })
  return {
    run: {
      meshSize,
      failure: null,
      status: summary.status,
      headline: summary.verdict.headline,
      equilibrium: balances
        ? { status: equilibrium?.status ?? "missing", value: equilibrium?.value ?? null }
        : null,
      mesh: summary.mesh,
      checks,
      errorProbe,
      tools: toolsOf(summary.run.toolchain),
      seconds: seconds(),
    },
    extra,
  }
}

/** The CalculiX deck of the run's final solve (the singularity re-solve when there was one). */
export const finalDeck = (scratchDir: string): string | null => {
  const runs = readdirSync(scratchDir)
    .filter((d) => /^run-\d+$/.test(d))
    .toSorted((a, b) => Number(b.slice(4)) - Number(a.slice(4)))
  const latest = runs[0]
  if (latest === undefined) return null
  for (const pass of ["pass2", "pass1"]) {
    const deck = join(scratchDir, latest, pass, "job.inp")
    if (existsSync(deck)) return deck
  }
  return null
}
