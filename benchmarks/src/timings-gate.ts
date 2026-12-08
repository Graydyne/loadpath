import { type Answer, type CcxBuild, STAGE_NAMES, type Stage, type Stages } from "./timings.ts"
import type { TimingsRecord } from "./timings.ts"

/*
 * The speed gate (spec 30): `bun run bench:timings --gate` judges a timings record against the
 * 60 s budget per stage and against the last accepted record, so a change cannot make a 200k
 * study slower, or its answer different, without someone seeing it. Pure: timings-main.ts reads
 * the files and the machine.
 */

/** A noisy number is worse than none: past these the run refuses to measure (or is marked noisy). */
export const QUIET = {
  /** The 1-minute load average. */
  load: 2,
  /**
   * MB swapped out during a 10 s look. Swap that is merely allocated stays "in use" on macOS long
   * after the pressure has gone, so the gate looks at swapping now, not at the swap file's size.
   */
  swappingMb: 10,
} as const

export interface QuietReading {
  readonly load: number
  /** null where it cannot be read (not macOS). */
  readonly swappingMb: number | null
}

/** Why this machine is too busy to measure on, or null when it is quiet. */
export const quietRefusal = (r: QuietReading): string | null => {
  if (r.load > QUIET.load)
    return `the 1-minute load average is ${r.load.toFixed(1)} (a measurement needs ${QUIET.load} or less)`
  if (r.swappingMb !== null && r.swappingMb > QUIET.swappingMb)
    return `the machine swapped out ${r.swappingMb} MB in 10 s (a measurement needs ${QUIET.swappingMb} MB or less)`
  return null
}

/** The element count the gate judges at. */
export const GATE_TARGET = 200_000

type Budget = Partial<Record<Stage, number>> & { readonly totalMs: number }

/**
 * Seconds per stage at 200k elements on an Apple-silicon laptop (spec 30 §6). The rest of the
 * 60 s (import, other solve work) is the margin. A build without PaStiX has a slower ccx line
 * until a faster solver ships there.
 */
export const BUDGETS: Record<CcxBuild, Budget> = {
  pastix: {
    meshMs: 9_000,
    deckWriteMs: 300,
    ccxMs: 25_000,
    readMs: 1_000,
    resolveMs: 15_000,
    summaryMs: 3_000,
    totalMs: 60_000,
  },
  spooles: {
    meshMs: 9_000,
    deckWriteMs: 300,
    ccxMs: 45_000,
    readMs: 1_000,
    resolveMs: 15_000,
    summaryMs: 3_000,
    totalMs: 90_000,
  },
}

/** A stage may run this far over its own line before the gate fails (the total may not). */
export const STAGE_SLACK = 1.2
/** The median total may grow this much against the accepted record. */
export const REGRESSION = 1.1
/** The trusted peak may move this much (relative) against the accepted record. */
export const PEAK_TOLERANCE = 0.01
/**
 * The equilibrium residual (% of the applied load) may grow to this many times the accepted one,
 * or to the floor, whichever is larger: below the floor it is round-off.
 */
export const RESIDUAL_GROWTH = 2
export const RESIDUAL_FLOOR_PCT = 0.01

export type GateResult =
  | { readonly kind: "refused"; readonly reason: string }
  | { readonly kind: "judged"; readonly failures: readonly string[] }

const s = (ms: number) => `${(ms / 1000).toFixed(1)} s`

const answerFailures = (build: CcxBuild, now: Answer, then: Answer): string[] => {
  const out: string[] = []
  if (now.verdict !== then.verdict)
    out.push(`${build}: the verdict is now ${now.verdict}, was ${then.verdict}`)
  if (now.trusted !== then.trusted)
    out.push(`${build}: the peak is now ${now.trusted ? "trusted" : "not trusted"}, was not`)
  if (now.peakMpa === null || then.peakMpa === null) {
    if (now.peakMpa !== then.peakMpa)
      out.push(
        `${build}: the trusted peak is now ${now.peakMpa ?? "none"}, was ${then.peakMpa ?? "none"}`,
      )
  } else if (Math.abs(now.peakMpa - then.peakMpa) > PEAK_TOLERANCE * Math.abs(then.peakMpa)) {
    out.push(
      `${build}: the trusted peak moved from ${then.peakMpa.toFixed(1)} to ${now.peakMpa.toFixed(1)} MPa (more than ${PEAK_TOLERANCE * 100} %)`,
    )
  }
  if (now.equilibriumPct === null) out.push(`${build}: no equilibrium check was reported`)
  else {
    const limit = Math.max(RESIDUAL_GROWTH * (then.equilibriumPct ?? 0), RESIDUAL_FLOOR_PCT)
    if (now.equilibriumPct > limit)
      out.push(
        `${build}: the equilibrium residual is ${now.equilibriumPct.toPrecision(2)} %, over ${limit.toPrecision(2)} %`,
      )
  }
  return out
}

/**
 * Judge `current` at GATE_TARGET: each build's median total within its budget, each budgeted stage
 * within STAGE_SLACK of its line, and, against `accepted` (when it has the build), a total no more
 * than REGRESSION of the accepted one and the same answer. A noisy record is refused, not judged.
 */
export const judge = (current: TimingsRecord, accepted: TimingsRecord | null): GateResult => {
  if (current.noisy)
    return {
      kind: "refused",
      reason:
        "the record is noisy (measured on a busy or swapping machine with --force); measure again on a quiet one",
    }
  const rows = current.rows.filter((r) => r.target === GATE_TARGET)
  if (rows.length === 0)
    return { kind: "refused", reason: `the record has no measurement at ${GATE_TARGET} elements` }
  const failures: string[] = []
  for (const row of rows) {
    const { build, median } = row
    const first = row.measurements[0]
    if (median === null || first === undefined) {
      failures.push(`${build}: every measurement failed (${row.failures.join("; ")})`)
      continue
    }
    const budget = BUDGETS[build]
    if (median.totalMs > budget.totalMs)
      failures.push(
        `${build}: the total is ${s(median.totalMs)}, over its budget of ${s(budget.totalMs)}`,
      )
    for (const [stage, line] of Object.entries(budget) as [keyof Stages, number][]) {
      if (stage === "totalMs") continue
      if (median[stage] > STAGE_SLACK * line)
        failures.push(
          `${build}: ${STAGE_NAMES[stage]} takes ${s(median[stage])}, over its ${s(line)} line by more than ${Math.round((STAGE_SLACK - 1) * 100)} %`,
        )
    }
    const before = accepted?.rows.find((r) => r.build === build && r.target === GATE_TARGET)
    const beforeFirst = before?.measurements[0]
    if (before === undefined || before.median === null || beforeFirst === undefined) continue
    if (median.totalMs > REGRESSION * before.median.totalMs)
      failures.push(
        `${build}: the total grew from ${s(before.median.totalMs)} to ${s(median.totalMs)} (more than ${Math.round((REGRESSION - 1) * 100)} %)`,
      )
    for (const m of row.measurements)
      for (const failure of answerFailures(build, m.answer, beforeFirst.answer))
        failures.push(failure)
  }
  return { kind: "judged", failures: [...new Set(failures)] }
}
