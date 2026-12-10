import { readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import {
  SAMPLE_NAMES,
  SampleNameSchema,
  type StaticSummary,
  VERDICT_OUTCOMES,
  decodeCommand,
} from "@loadpath/contracts"
import { createSession, resolveTools } from "@loadpath/server"
import { withTempDir } from "@loadpath/temp"
import { Result, Schema } from "effect"
import { type Drift, type FrozenTools, type FrozenView, judgeDrift } from "./frozen.ts"
import { BENCH_AUTHOR, toolsOf } from "./run.ts"
import { staticSummaryOf } from "./study-answer.ts"

/*
 * The verdicts of the samples Loadpath ships, pinned. Each sample is opened the way the app opens
 * it (study.sample), set up, solved on the default mesh and judged against its pin in
 * benchmarks/sample-verdicts.json. The closed-form cases check that the solver is right; these
 * check that what a person sees on the first part they open has not moved without anyone
 * deciding it should. packaging/src/verify.ts solves the same pins with a bundle's tools.
 *
 * A pin is a regression reference, not an accuracy reference: when a deliberate change moves a
 * verdict (a material's yield, the mesh defaults, how peaks are read), the pin is updated in the
 * same change, and the failure message says which of stress and yield moved. The pin's 1 % is the
 * cross-platform check, as a case's reference tolerance is; on one platform the safety factor and
 * peak stress are also held to their frozen values (frozen.ts), like every case's quantities.
 */

const SAMPLE_VERDICTS = resolve(import.meta.dirname, "..", "sample-verdicts.json")

const PinSchema = Schema.Struct({
  sample: SampleNameSchema,
  /** What the pinned number measures, and why it last changed. */
  why: Schema.NonEmptyString,
  /** Commands after study.sample opens the sample; empty when it ships a ready-to-run study. */
  setup: Schema.Array(Schema.Unknown),
  outcome: Schema.Literals(VERDICT_OUTCOMES),
  safetyFactor: Schema.Finite,
  /** The trusted peak von Mises, MPa: the stress behind the safety factor. */
  vonMises: Schema.Finite,
  /** mesh.set sizes, coarse to fine, the sample is swept across (sweepSample). */
  meshes: Schema.NonEmptyArray(Schema.String),
})

export type SamplePin = typeof PinSchema.Type

const PinsFileSchema = Schema.Struct({
  /**
   * How far a safety factor or peak von Mises may sit from its pin, relative, with the reason. At
   * most 5 %, the closed-form stress tolerance: a wider band would not be a pin.
   */
  tolerance: Schema.Struct({
    relative: Schema.Finite.check(Schema.isBetween({ minimum: 1e-6, maximum: 0.05 })),
    why: Schema.NonEmptyString,
  }),
  samples: Schema.NonEmptyArray(PinSchema),
})

export type SamplePins = typeof PinsFileSchema.Type

/**
 * The pins. Every shipped sample must have exactly one, and every setup command must decode with
 * the product's own decoder; the commands stay as written, so the session gets them as a client
 * sends them.
 */
export const loadSamplePins = (
  path: string = SAMPLE_VERDICTS,
): Result.Result<SamplePins, string> => {
  const file = Schema.decodeUnknownResult(PinsFileSchema)(JSON.parse(readFileSync(path, "utf8")), {
    onExcessProperty: "error",
  })
  if (Result.isFailure(file)) return Result.fail(`${path}: ${file.failure.message}`)
  const pinned = file.success.samples.map((p) => p.sample)
  const unpinned = SAMPLE_NAMES.filter((name) => !pinned.includes(name))
  if (unpinned.length > 0)
    return Result.fail(
      `${path}: no pinned verdict for the shipped sample(s) ${unpinned.join(", ")}`,
    )
  const twice = pinned.find((name, i) => pinned.indexOf(name) !== i)
  if (twice !== undefined) return Result.fail(`${path}: ${twice} is pinned twice`)
  for (const pin of file.success.samples)
    for (const raw of pin.setup) {
      const decoded = decodeCommand(raw)
      if (Result.isFailure(decoded))
        return Result.fail(`${path}: ${pin.sample}: ${decoded.failure.message}`)
    }
  return Result.succeed(file.success)
}

/** What a solved sample is judged on, read from its summary. */
export interface SampleVerdict {
  readonly outcome: StaticSummary["verdict"]["outcome"]
  readonly safetyFactor: number | null
  readonly vonMises: number | null
}

const verdictOf = (summary: StaticSummary): SampleVerdict => ({
  outcome: summary.verdict.outcome,
  safetyFactor: summary.peaks.safetyFactor?.min ?? null,
  vonMises: summary.peaks.vonMises?.value ?? null,
})

const pct = (got: number, pinned: number) => {
  const change = (100 * (got - pinned)) / Math.abs(pinned)
  return `${change >= 0 ? "+" : ""}${change.toFixed(1)} %`
}

/**
 * Why `got` does not match its pin, in words; empty when it does. When the safety factor moved
 * and the stress did not, the cause is the yield strength (SF = yield / von Mises), and the
 * reason says so with both yields.
 */
export const judgeSample = (pin: SamplePin, got: SampleVerdict, tolerance: number): string[] => {
  const within = (value: number | null, pinned: number) =>
    value !== null && Math.abs(value - pinned) <= tolerance * Math.abs(pinned)
  const reasons: string[] = []
  if (got.outcome !== pin.outcome)
    reasons.push(`the verdict is "${got.outcome}", pinned "${pin.outcome}"`)
  const stressHeld = within(got.vonMises, pin.vonMises)
  if (!stressHeld)
    reasons.push(
      got.vonMises === null
        ? `no trusted peak von Mises, pinned ${pin.vonMises} MPa`
        : `peak von Mises ${got.vonMises.toFixed(3)} MPa, pinned ${pin.vonMises} MPa (${pct(got.vonMises, pin.vonMises)})`,
    )
  if (!within(got.safetyFactor, pin.safetyFactor)) {
    if (got.safetyFactor === null) reasons.push(`no safety factor, pinned ${pin.safetyFactor}`)
    else {
      const moved = `safety factor ${got.safetyFactor.toFixed(4)}, pinned ${pin.safetyFactor} (${pct(got.safetyFactor, pin.safetyFactor)})`
      const yieldThen = pin.safetyFactor * pin.vonMises
      const yieldNow = got.vonMises === null ? null : got.safetyFactor * got.vonMises
      reasons.push(
        stressHeld && yieldNow !== null
          ? `${moved} with the stress unchanged: the yield strength went from ${yieldThen.toFixed(1)} to ${yieldNow.toFixed(1)} MPa`
          : moved,
      )
    }
  }
  return reasons
}

export interface SampleResult {
  readonly sample: SamplePin["sample"]
  readonly pass: boolean
  readonly reasons: readonly string[]
  readonly got: SampleVerdict | null
  /** The safety factor and peak stress against their frozen values on this platform. */
  readonly drift: Drift | null
  /** The solver build and mesher behind the numbers; null when the sample did not solve. */
  readonly tools: FrozenTools | null
}

const TOOLS = resolveTools()

/**
 * Open, set up and solve one sample as the app does: on the default mesh, or at `mesh` (a
 * mesh.set size: a preset or "0.7 mm"). The summary, or why there is none.
 */
const solveSample = async (
  pin: SamplePin,
  mesh?: string,
): Promise<Result.Result<StaticSummary, string>> =>
  withTempDir(`loadpath-sample-${pin.sample}-`, async (workDir) => {
    const session = createSession({ workDir, scratchDir: join(workDir, ".scratch"), tools: TOOLS })
    const commands = [
      { cmd: "study.sample", name: pin.sample },
      ...pin.setup,
      ...(mesh === undefined ? [] : [{ cmd: "mesh.set", size: mesh }]),
      { cmd: "study.run" },
    ]
    let last: unknown = null
    for (const cmd of commands) {
      const done = await session.execute(cmd, BENCH_AUTHOR)
      if (!done.ok) return Result.fail(`${JSON.stringify(cmd)}: ${done.error.message}`)
      last = done.value
    }
    const answered = staticSummaryOf(last)
    return answered.ok ? Result.succeed(answered.summary) : Result.fail(answered.failure)
  })

/**
 * Solve one sample on the default mesh and judge it against its pin (the cross-platform check,
 * within `tolerance`) and, when `frozen` has values for this platform, against its frozen values.
 */
export const runSample = async (
  pin: SamplePin,
  tolerance: number,
  frozen: FrozenView | null,
): Promise<SampleResult> => {
  const solved = await solveSample(pin)
  if (Result.isFailure(solved))
    return {
      sample: pin.sample,
      pass: false,
      reasons: [solved.failure],
      got: null,
      drift: null,
      tools: null,
    }
  const got = verdictOf(solved.success)
  const tools = toolsOf(solved.success.run.toolchain)
  const drift =
    frozen === null ? null : judgeDrift(frozen, "samples", pin.sample, sampleValues(got), tools)
  const reasons = [...judgeSample(pin, got, tolerance), ...(drift?.reasons ?? [])]
  return { sample: pin.sample, pass: reasons.length === 0, reasons, got, drift, tools }
}

/** What a sample's frozen values are: its safety factor and the peak stress behind it. */
export const sampleValues = (got: SampleVerdict) => [
  { check: "safetyFactor", value: got.safetyFactor },
  { check: "vonMises", value: got.vonMises },
]

export const sampleLine = (r: SampleResult): string =>
  r.pass
    ? `  pass     sample ${r.sample}: safety factor ${r.got?.safetyFactor?.toFixed(4) ?? "none"}`
    : `  FAIL     sample ${r.sample}: ${r.reasons.join("; ")}. If the change is intended, update ${SAMPLE_VERDICTS} and say why.`

/**
 * How far apart the safety factors of one sample on different meshes may be, when none of the runs
 * reads "Not trusted": 10 %, the app's own convergence limit (GROWTH_LIMIT). A verdict the app
 * trusts must not depend on the mesh by more than the app says it checks.
 */
const MESH_BAND = 0.1

/** One sample solved at one mesh size, and how long it took. */
export interface MeshRun {
  readonly mesh: string
  readonly summary: StaticSummary
  readonly seconds: number
}

/** Solve a sample at each of its sweep meshes (the pin's `meshes`), coarse to fine. */
export const sweepSample = async (
  pin: SamplePin,
  meshes: readonly string[] = pin.meshes,
): Promise<Result.Result<readonly MeshRun[], string>> => {
  const runs: MeshRun[] = []
  for (const mesh of meshes) {
    const started = performance.now()
    const solved = await solveSample(pin, mesh)
    if (Result.isFailure(solved)) return Result.fail(`${mesh}: ${solved.failure}`)
    runs.push({ mesh, summary: solved.success, seconds: (performance.now() - started) / 1000 })
  }
  return Result.succeed(runs)
}

const convergenceOf = (s: StaticSummary) => s.quality.checks.find((c) => c.id === "convergence")

/**
 * Why a sweep breaks the rule that a trusted verdict does not depend on the mesh; empty when it
 * holds. Every run not marked "Not trusted" (red) must give the same safety factor within
 * MESH_BAND, and a run whose own check saw its number move by more must be red and say so.
 */
export const sweepReasons = (runs: readonly MeshRun[]): string[] => {
  const reasons: string[] = []
  const trusted = runs.filter((r) => r.summary.quality.badge !== "red")
  const factors = trusted.flatMap((r) => r.summary.peaks.safetyFactor.min ?? [])
  if (factors.length > 1) {
    const spread = Math.max(...factors) / Math.min(...factors) - 1
    if (spread > MESH_BAND)
      reasons.push(
        `the safety factor reads ${factors.map((f) => f.toFixed(3)).join(", ")} on meshes ${trusted.map((r) => r.mesh).join(", ")}, ${(100 * spread).toFixed(0)} % apart, and none says it is not trusted`,
      )
  }
  for (const r of runs) {
    const check = convergenceOf(r.summary)
    if (Math.abs(check?.value ?? 0) <= MESH_BAND * 100) continue
    if (r.summary.quality.badge !== "red" || check?.fix === undefined)
      reasons.push(
        `${r.mesh}: the number moved ${check?.value?.toFixed(0)} % but the run does not read "Not trusted" with a fix`,
      )
  }
  return reasons
}

/** One line per run: the numbers a person compares across meshes. */
export const sweepLine = (sample: string, r: MeshRun): string => {
  const s = r.summary
  const check = convergenceOf(s)
  return `  ${sample} at ${r.mesh}: ${s.mesh.nodes} nodes, ${r.seconds.toFixed(0)} s, safety factor ${s.peaks.safetyFactor.min?.toFixed(4) ?? "none"} (von Mises ${s.peaks.vonMises.value?.toFixed(3) ?? "none"} MPa) at ${s.peaks.governing?.region ?? "nowhere"}, ${s.quality.badge}, convergence ${check?.status ?? "missing"} (${check?.value?.toFixed(1) ?? "–"} %)${check?.status === "pass" ? "" : `: ${check?.message ?? ""}`}`
}
