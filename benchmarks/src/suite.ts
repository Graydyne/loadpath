import { join } from "node:path"
import { type DeckCheckResult, runDeckChecks } from "./calculix-tests.ts"
import { type BenchCase, type SupportedCase, TOLERANCE, type Tier } from "./cases.ts"
import { type CrossCheckResult, crossCheck } from "./crosscheck.ts"
import type { Reference } from "./formulas.ts"
import { GRADE_MEANING, type Grade, gradeOf } from "./grade.ts"
import { type Drift, type FrozenView, judgeDrift } from "./frozen.ts"
import { type CheckResult, type MeshRun, frozenQuantities, meshSlug, runCase } from "./run.ts"

/*
 * A suite run: every case at its mesh sizes, in parallel up to a limit, judged against the PRD's
 * pass rules. A supported case passes when its final (finest) run produced a result, the
 * equilibrium check passed, every quantity is within tolerance, every quantity is within the
 * drift band of its frozen value on this platform (frozen.ts) and, in convergence mode, no
 * quantity moved by more than its tolerance between the last two meshes. Pending cases, written
 * down before the feature they need, are reported: neither passed nor failed. Alongside the
 * cases, the CalculiX test-suite decks are run with our ccx and compared with their references.
 */

/** Where the CalculiX test suite is, or why it could not be loaded. */
export type CalculixTests = { readonly testDir: string } | { readonly unavailable: string }

export type MeshMode = "reference" | "convergence" | "quick"

export interface SuiteOptions {
  /** reference: finest mesh only. convergence: every mesh size. quick: coarsest only (tests). */
  readonly mode: MeshMode
  readonly concurrency: number
  /** Run tier 3 cross-checks for the cases that define one. */
  readonly crossChecks: boolean
  /** Where each run's scratch files go (`<runsDir>/<case>/<mesh>`). */
  readonly runsDir: string
  /** Run the CalculiX test-suite decks (null: skip them). */
  readonly calculixTests: CalculixTests | null
  /**
   * The frozen values the finest mesh is held to, on this platform; null: none (a quick run's
   * coarse mesh is never held to them).
   */
  readonly frozen: FrozenView | null
  readonly onProgress?: (line: string) => void
}

interface ConvergenceRow {
  readonly id: string
  readonly coarse: number | null
  readonly fine: number | null
  /** (fine − coarse) / |fine|. */
  readonly change: number | null
}

export interface SupportedResult {
  readonly id: string
  readonly tier: Tier
  readonly title: string
  readonly summary: string
  readonly status: "supported"
  readonly pass: boolean
  /** Why the case failed, in words; empty when it passed. */
  readonly reasons: readonly string[]
  readonly references: readonly (Reference & { readonly check: string })[]
  /** Coarse to fine; the last run is the one judged. */
  readonly runs: readonly MeshRun[]
  readonly convergence: readonly ConvergenceRow[] | null
  readonly crossCheck: CrossCheckResult | null
  /** The final run against its frozen values; null when not held to any (no values, quick run). */
  readonly drift: Drift | null
  /**
   * A known failure: why it fails and the grade it is written down with, the grade this run
   * measured (null: it passed) and whether the two agree. Null for an ordinary case.
   */
  readonly knownFailure: KnownFailureOutcome | null
}

export interface KnownFailureOutcome {
  readonly reason: string
  readonly grade: Grade
  readonly measured: Grade | null
  /** The case still fails, with the grade it is written down with. */
  readonly holds: boolean
}

interface PendingResult {
  readonly id: string
  readonly tier: Tier
  readonly title: string
  readonly summary: string
  readonly status: "pending"
  readonly reason: string
  readonly references: readonly (Reference & {
    readonly quantity: string
    readonly tolerance: number
  })[]
}

interface SkippedResult {
  readonly id: string
  readonly tier: Tier
  readonly title: string
  readonly summary: string
  readonly status: "skipped"
  readonly reason: string
  readonly references: readonly []
}

export type CaseResult = SupportedResult | PendingResult | SkippedResult

type DeckChecks = { readonly rows: readonly DeckCheckResult[] } | { readonly unavailable: string }

export interface SuiteResult {
  readonly mode: MeshMode
  readonly cases: readonly CaseResult[]
  /** Ordinary cases (known failures apart) that pass, and how many there are. */
  readonly passed: number
  readonly supported: number
  /** Cases that run and miss their reference for a written-down reason, graded. */
  readonly knownFailures: number
  readonly pending: number
  readonly skipped: number
  /** CalculiX test-suite decks run with our ccx; null when not run. */
  readonly decks: DeckChecks | null
  readonly crossChecks: { readonly passed: number; readonly total: number }
  /**
   * The drift band the finest meshes were held to on `platform`; `held` is false when the
   * platform has no frozen values yet (only the reference tolerances applied). Null: not judged.
   */
  readonly frozen: {
    readonly platform: string
    readonly band: number
    readonly held: boolean
  } | null
  readonly seconds: number
}

const sizesFor = (bench: SupportedCase, mode: MeshMode): readonly string[] => {
  const coarse = bench.meshSizes[0]
  const fine = bench.meshSizes[bench.meshSizes.length - 1] ?? coarse
  if (mode === "quick") return [coarse]
  // An error probe compares meshes, so its case runs them all.
  return mode === "convergence" || bench.errorProbe !== null ? bench.meshSizes : [fine]
}

/** Why the error estimate at the case's probe point did not fall with every finer mesh. */
export const errorProbeReasons = (
  probe: SupportedCase["errorProbe"],
  runs: readonly Pick<MeshRun, "meshSize" | "errorProbe">[],
): string[] => {
  if (probe === null || runs.length < 2) return []
  return runs.flatMap((run, i) => {
    const before = runs[i - 1]
    if (before === undefined) return []
    if (run.errorProbe === null || before.errorProbe === null)
      return [`${probe.quantity}: no error estimate at ${run.meshSize}`]
    return run.errorProbe < before.errorProbe
      ? []
      : [
          `${probe.quantity}: the error estimate did not fall from ${before.meshSize} (${before.errorProbe.toPrecision(3)}) to ${run.meshSize} (${run.errorProbe.toPrecision(3)})`,
        ]
  })
}

const pct = (x: number) => `${(100 * x).toFixed(2)} %`

/**
 * A case that checks the `refused` metric expects the run to be refused (a block friction cannot
 * hold): the refusal is its answer, judged by that check, and a refused run's equilibrium is not
 * asked for (the stabilising springs that carry the load sit outside the supports).
 */
const expectsRefusal = (bench: SupportedCase): boolean =>
  bench.checks.some(
    (c) => typeof c.field === "object" && "metric" in c.field && c.field.metric === "refused",
  )

const judge = (final: MeshRun, refusalExpected: boolean): string[] => {
  if (final.failure !== null) return [`${final.failure.code}: ${final.failure.message}`]
  if (refusalExpected && final.status === "refused")
    return final.checks.flatMap((c) => (c.pass ? [] : [`${c.quantity}: not as expected`]))
  const reasons: string[] = []
  if (final.status === "refused") reasons.push(`result refused: ${final.headline ?? ""}`)
  // A refusal without fields leaves nothing to probe; the refusal itself is the reason.
  if (final.status === "refused" && final.checks.every((c) => c.computed === null)) return reasons
  if (final.equilibrium !== null && final.equilibrium.status !== "pass") {
    reasons.push(
      `equilibrium check ${final.equilibrium.status}${final.equilibrium.value === null ? "" : ` (${final.equilibrium.value.toPrecision(3)} %)`}`,
    )
  }
  for (const c of final.checks) {
    if (c.pass) continue
    reasons.push(
      c.computed === null || c.error === null
        ? `${c.quantity}: no value (${c.note ?? "probe failed"})`
        : `${c.quantity}: error ${pct(c.error)} exceeds ${pct(c.tolerance)}${c.note === null ? "" : ` (${c.note})`}`,
    )
  }
  return reasons
}

/**
 * The grade a failing run earns: its worst quantity's error in tolerances (grade.ts); D when the
 * run failed, a quantity has no value or the equilibrium check did not pass. A run whose refusal
 * is its answer (`refusalExpected`, as `judge` reads it) is not asked for equilibrium: a refused
 * run has none. Null: it passed.
 */
export const measuredGrade = (
  final: Pick<MeshRun, "failure" | "equilibrium" | "checks">,
  reasons: readonly string[],
  refusalExpected = false,
): Grade | null => {
  if (reasons.length === 0) return null
  if (final.failure !== null) return "D"
  if (!refusalExpected && final.equilibrium !== null && final.equilibrium.status !== "pass")
    return "D"
  let worst = 0
  for (const c of final.checks) {
    if (c.error === null) return "D"
    // Within its tolerance a quantity is no error at all (an exact outcome has tolerance 0).
    if (Math.abs(c.error) > c.tolerance) worst = Math.max(worst, Math.abs(c.error) / c.tolerance)
  }
  // Failing for another reason (a mesh that did not converge) with every quantity in tolerance.
  return gradeOf(worst) ?? "A"
}

/** A known failure against what its case file says: why it no longer matches, if it does not. */
export const judgeKnownFailure = (
  declared: { readonly reason: string; readonly grade: Grade },
  measured: Grade | null,
): { readonly outcome: KnownFailureOutcome; readonly reasons: readonly string[] } => {
  const holds = measured === declared.grade
  const reasons = holds
    ? []
    : measured === null
      ? [
          `known failure now passes: make it a supported case and freeze it with bun run bench:bless`,
        ]
      : [
          `known failure grade moved from ${declared.grade} to ${measured} (${GRADE_MEANING[measured]}): update the case's grade and reason`,
        ]
  return { outcome: { ...declared, measured, holds }, reasons }
}

/** A quantity on the two meshes; for a check along a path, the point that changed most. */
const changeOf = (id: string, coarse: CheckResult | undefined, fine: CheckResult): ConvergenceRow =>
  frozenQuantities([fine])
    .map((f, i): ConvergenceRow => {
      const c = coarse === undefined ? null : (frozenQuantities([coarse])[i]?.value ?? null)
      return {
        id,
        coarse: c,
        fine: f.value,
        change: c === null || f.value === null ? null : (f.value - c) / Math.abs(f.value),
      }
    })
    .reduce((most, row) => (Math.abs(row.change ?? 0) > Math.abs(most.change ?? 0) ? row : most))

/** Each check on the last two meshes. */
export const convergenceOf = (runs: readonly MeshRun[]): ConvergenceRow[] | null => {
  const fine = runs[runs.length - 1]
  const coarse = runs[runs.length - 2]
  if (fine === undefined || coarse === undefined) return null
  return fine.checks.map((f) =>
    changeOf(
      f.id,
      coarse.checks.find((c) => c.id === f.id),
      f,
    ),
  )
}

const runSupported = async (
  bench: SupportedCase,
  options: SuiteOptions,
): Promise<SupportedResult> => {
  const sizes = sizesFor(bench, options.mode)
  const runs: MeshRun[] = []
  let cross: CrossCheckResult | null = null
  for (const [i, size] of sizes.entries()) {
    const last = i === sizes.length - 1
    const spec = options.crossChecks && last ? bench.crossCheck : null
    const scratch = join(options.runsDir, bench.id, meshSlug(size))
    const { run, extra } = await runCase(
      bench,
      size,
      scratch,
      spec === null ? undefined : (context) => crossCheck(context, spec),
    )
    runs.push(run)
    if (extra !== undefined) cross = extra
    options.onProgress?.(
      `${bench.id} @ ${size}: ${run.failure === null ? (run.status ?? "") : run.failure.code} in ${run.seconds.toFixed(1)} s`,
    )
  }
  const final = runs[runs.length - 1]
  const convergence = options.mode === "convergence" ? convergenceOf(runs) : null
  // On a converged mesh (PRD): halving the mesh must not move a quantity by more than its tolerance.
  const unconverged = (convergence ?? []).flatMap((row) => {
    const tolerance = final?.checks.find((c) => c.id === row.id)?.tolerance ?? 0
    return row.change !== null && Math.abs(row.change) > tolerance
      ? [`${row.id}: not converged, changed ${pct(row.change)} between the last two meshes`]
      : []
  })
  // A known failure has no frozen values: bless refuses a case that misses its reference.
  const drift =
    options.frozen === null ||
    options.mode === "quick" ||
    final === undefined ||
    bench.knownFailure !== null
      ? null
      : judgeDrift(options.frozen, "cases", bench.id, frozenQuantities(final.checks), final.tools)
  const reasons =
    final === undefined
      ? ["no run"]
      : [
          ...judge(final, expectsRefusal(bench)),
          ...unconverged,
          ...errorProbeReasons(bench.errorProbe, runs),
          ...(final.failure === null ? (drift?.reasons ?? []) : []),
        ]
  const known =
    bench.knownFailure === null
      ? null
      : judgeKnownFailure(
          bench.knownFailure,
          final === undefined ? "D" : measuredGrade(final, reasons, expectsRefusal(bench)),
        )
  return {
    id: bench.id,
    tier: bench.tier,
    title: bench.title,
    summary: bench.summary,
    status: "supported",
    pass: reasons.length === 0,
    reasons: [...reasons, ...(known?.reasons ?? [])],
    references: bench.checks.map((c) => ({ ...c.reference, check: c.id })),
    runs,
    convergence,
    crossCheck: cross,
    drift,
    knownFailure: known?.outcome ?? null,
  }
}

/** Run `tasks` with at most `limit` in flight, keeping the input order in the output. */
const pool = async <A, B>(items: readonly A[], limit: number, task: (a: A) => Promise<B>) => {
  const out: B[] = Array.from({ length: items.length })
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      const item = items[i]
      if (item !== undefined) out[i] = await task(item)
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker))
  return out
}

const describe = (bench: BenchCase) => ({
  id: bench.id,
  tier: bench.tier,
  title: bench.title,
  summary: bench.summary,
})

const runDecks = async (options: SuiteOptions): Promise<DeckChecks | null> => {
  const source = options.calculixTests
  if (source === null) return null
  if ("unavailable" in source) return source
  const rows = await runDeckChecks(
    source.testDir,
    join(options.runsDir, "calculix-decks"),
    TOLERANCE.crossCheck,
  )
  for (const r of rows) {
    options.onProgress?.(`calculix deck ${r.deck}: ${r.pass ? "pass" : "FAIL"}`)
  }
  return { rows }
}

/** Passed and total CalculiX test-suite decks (0 of 0 when not run). */
export const deckCount = (result: SuiteResult) => {
  const rows = result.decks !== null && "rows" in result.decks ? result.decks.rows : []
  return { passed: rows.filter((r) => r.pass).length, total: rows.length }
}

export const runSuite = async (
  cases: readonly BenchCase[],
  options: SuiteOptions,
): Promise<SuiteResult> => {
  const started = performance.now()
  const results = await pool(cases, options.concurrency, async (bench): Promise<CaseResult> =>
    bench.status === "supported"
      ? runSupported(bench, options)
      : bench.status === "skipped"
        ? { ...describe(bench), status: "skipped", reason: bench.reason, references: [] }
        : {
            ...describe(bench),
            status: "pending",
            reason: bench.reason,
            references: bench.checks.map((c) => ({
              ...c.reference,
              quantity: c.quantity,
              tolerance: c.tolerance,
            })),
          },
  )
  const decks = await runDecks(options)
  const runnable = results.filter((r) => r.status === "supported")
  const supported = runnable.filter((r) => r.knownFailure === null)
  const crossChecks = runnable.flatMap((r) => (r.crossCheck === null ? [] : [r.crossCheck]))
  return {
    mode: options.mode,
    cases: results,
    passed: supported.filter((r) => r.pass).length,
    supported: supported.length,
    knownFailures: runnable.length - supported.length,
    pending: results.filter((r) => r.status === "pending").length,
    skipped: results.filter((r) => r.status === "skipped").length,
    decks,
    crossChecks: { passed: crossChecks.filter((c) => c.pass).length, total: crossChecks.length },
    frozen:
      options.frozen === null || options.mode === "quick"
        ? null
        : {
            platform: options.frozen.platform,
            band: options.frozen.band,
            held: options.frozen.values !== null,
          },
    seconds: (performance.now() - started) / 1000,
  }
}

/**
 * The suite fails when a supported tier 1 or tier 3 case fails, a known failure of those tiers no
 * longer fails the way its case file says (it passes, or its grade moved), a cross-check fails, or
 * a CalculiX test-suite deck disagrees with its reference. Tier 2 cases are reported but do not
 * gate.
 */
export const suiteFailed = (result: SuiteResult): boolean => {
  const decks = deckCount(result)
  return (
    result.cases.some(
      (c) =>
        c.status === "supported" &&
        c.tier !== 2 &&
        (c.knownFailure === null ? !c.pass : !c.knownFailure.holds),
    ) ||
    result.crossChecks.passed < result.crossChecks.total ||
    decks.passed < decks.total
  )
}

export const headline = (result: SuiteResult): string =>
  `${result.passed} of ${result.supported} cases pass` +
  (result.knownFailures > 0
    ? `; ${result.knownFailures} known ${result.knownFailures === 1 ? "failure" : "failures"} (run, graded and explained)`
    : "") +
  (result.pending > 0
    ? `; ${result.pending} more pending (written down before the features they need)`
    : "") +
  (result.skipped > 0 ? `; ${result.skipped} skipped (reference data not loaded)` : "")
