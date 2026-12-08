import type { RunStage } from "@loadpath/contracts"
import { Schema } from "effect"

/*
 * `bun run bench:timings`: where the time of a study goes, stage by stage, with each ccx build.
 * This file is the pure part: splitting a run's progress marks and the solver's own timings into
 * stages, the record the run writes, and the report table. timings-run.ts drives the product;
 * timings-gate.ts judges a record against the budget and the last accepted one.
 */

/** The ccx builds measured: scripts/build-ccx-pastix.sh's and the conda-forge one (no PaStiX). */
export const CCX_BUILDS = ["pastix", "spooles"] as const
export type CcxBuild = (typeof CCX_BUILDS)[number]

/** A run.progress event seen during study.run: its stage, the fraction within it, ms since start. */
export interface Mark {
  readonly stage: RunStage
  readonly within: number
  readonly atMs: number
}

/** What solveLinearStatic writes to TIMINGS_FILE in its work directory. */
export const SolveTimingsSchema = Schema.Struct({
  solver: Schema.String,
  nodes: Schema.Finite,
  elements: Schema.Finite,
  prepareMs: Schema.Finite,
  deckWriteMs: Schema.Finite,
  ccxMs: Schema.Finite,
  readMs: Schema.Finite,
  postMs: Schema.Finite,
})
export type SolveTimings = typeof SolveTimingsSchema.Type
export const decodeSolveTimings = Schema.decodeUnknownResult(
  Schema.fromJsonString(SolveTimingsSchema),
)

/** One study's time by stage, ms. The stages add up to `totalMs`. */
export const StagesSchema = Schema.Struct({
  importMs: Schema.Finite,
  /** Check, mesh and map the setup onto the mesh, up to the first solve. */
  meshMs: Schema.Finite,
  deckWriteMs: Schema.Finite,
  /** The ccx process: assembly, factorisation, stress recovery. */
  ccxMs: Schema.Finite,
  /** Reading and parsing the .frd and .dat files. */
  readMs: Schema.Finite,
  /** The rest of the first solve: constraint and load compilation, von Mises and principals. */
  otherSolveMs: Schema.Finite,
  /** The singularity check: finding hot spots, the refined mesh and its solve. 0 without spots. */
  resolveMs: Schema.Finite,
  /** Skin, extremes, quality checks and the summary. */
  summaryMs: Schema.Finite,
  totalMs: Schema.Finite,
})
export type Stages = typeof StagesSchema.Type
export type Stage = keyof Stages

const STAGE_KEYS = Object.keys(StagesSchema.fields) as readonly Stage[]

const firstAt = (marks: readonly Mark[], stage: RunStage, within: number): number | undefined =>
  marks.find((m) => m.stage === stage && m.within === within)?.atMs

/**
 * Split a study into stages from the progress marks of its study.run (which took `runMs`), the
 * import's time and the first solve's own timings. A run without some mark (it failed, or the
 * pipeline's stages changed) is a string saying which, never a row with a stage silently zero.
 */
export const splitStages = (
  importMs: number,
  runMs: number,
  marks: readonly Mark[],
  firstSolve: SolveTimings,
): Stages | string => {
  const solving = firstAt(marks, "solving", 0)
  const checking = firstAt(marks, "checking-singularities", 0)
  const post = firstAt(marks, "post", 0)
  if (solving === undefined || checking === undefined || post === undefined)
    return `study.run reported no ${solving === undefined ? "solving" : checking === undefined ? "checking-singularities" : "post"} stage`
  const solveMs = checking - solving
  const { deckWriteMs, ccxMs, readMs } = firstSolve
  return {
    importMs,
    meshMs: solving,
    deckWriteMs,
    ccxMs,
    readMs,
    otherSolveMs: Math.max(0, solveMs - deckWriteMs - ccxMs - readMs),
    resolveMs: post - checking,
    summaryMs: runMs - post,
    totalMs: importMs + runMs,
  }
}

/**
 * The longest time study.run (which took `runMs`) went without a progress event: what a person
 * watching the progress bar sees as a stall.
 */
export const longestStallMs = (marks: readonly Mark[], runMs: number): number => {
  const times = [0, ...marks.map((m) => m.atMs).toSorted((a, b) => a - b), runMs]
  return times.slice(1).reduce((worst, t, i) => Math.max(worst, t - (times[i] ?? t)), 0)
}

/** The singularity re-solve's own split, when there was one. */
export const ResolveSchema = Schema.Struct({
  /** Hot-spot search and the check's mesh (all of its attempts). */
  meshMs: Schema.Finite,
  /** How many times the check meshed: past its node budget it drops a spot and meshes again. */
  meshAttempts: Schema.Finite,
  solveMs: Schema.Finite,
  nodes: Schema.Finite,
  elements: Schema.Finite,
  solver: Schema.String,
})
export type Resolve = typeof ResolveSchema.Type

export const splitResolve = (marks: readonly Mark[], secondSolve: SolveTimings): Resolve | null => {
  const checking = firstAt(marks, "checking-singularities", 0)
  const solving = firstAt(marks, "checking-singularities", 0.5)
  const post = firstAt(marks, "post", 0)
  if (checking === undefined || solving === undefined || post === undefined) return null
  return {
    meshMs: solving - checking,
    meshAttempts: marks.filter((m) => m.stage === "checking-singularities" && m.within === 0.1)
      .length,
    solveMs: post - solving,
    nodes: secondSolve.nodes,
    elements: secondSolve.elements,
    solver: secondSolve.solver,
  }
}

/** The 1-minute load average at the start of a measurement and the highest seen during it. */
export const LoadSchema = Schema.Struct({
  start: Schema.Finite,
  peak: Schema.Finite,
  /** MB the machine swapped out during the run (macOS); null where it cannot be read. */
  swappedMb: Schema.NullOr(Schema.Finite),
})
export type Load = typeof LoadSchema.Type

/** What the study answered: a speed change must leave it as it was (timings-gate.ts). */
export const AnswerSchema = Schema.Struct({
  verdict: Schema.String,
  /** The trusted peak von Mises, MPa; null when every hot spot was a singularity. */
  peakMpa: Schema.NullOr(Schema.Finite),
  trusted: Schema.Boolean,
  /** The equilibrium check's residual, % of the applied load; null when the check did not run. */
  equilibriumPct: Schema.NullOr(Schema.Finite),
})
export type Answer = typeof AnswerSchema.Type

/** One timed study. */
export const MeasurementSchema = Schema.Struct({
  load: LoadSchema,
  nodes: Schema.Finite,
  elements: Schema.Finite,
  /** The linear solver the product chose for the first solve. */
  solver: Schema.String,
  stages: StagesSchema,
  resolve: Schema.NullOr(ResolveSchema),
  answer: AnswerSchema,
  longestStallMs: Schema.Finite,
})
export type Measurement = typeof MeasurementSchema.Type

/** Every measurement of one build at one mesh size, and their median per stage. */
export const TimingRowSchema = Schema.Struct({
  build: Schema.Literals(CCX_BUILDS),
  /** The element count the size aims at (the row's label). */
  target: Schema.Finite,
  /** The mesh size asked for (mesh.set). */
  meshSize: Schema.String,
  measurements: Schema.Array(MeasurementSchema),
  /** Why a measurement failed, one line each. */
  failures: Schema.Array(Schema.String),
  /** Per stage, the median over `measurements`; null when none succeeded. */
  median: Schema.NullOr(StagesSchema),
})
export type TimingRow = typeof TimingRowSchema.Type

export const MachineSchema = Schema.Struct({
  platform: Schema.String,
  cpu: Schema.String,
  cores: Schema.Finite,
  /** The fastest core cluster's size (Apple silicon's `hw.perflevel0.physicalcpu`), else null. */
  topCores: Schema.NullOr(Schema.Finite),
  memoryGb: Schema.Finite,
})
export type Machine = typeof MachineSchema.Type

/** What `bun run bench:timings` writes to benchmarks/runs/timings.json. */
export const TimingsRecordSchema = Schema.Struct({
  generatedAt: Schema.String,
  /** The commit measured, with "+dirty" when the tree had changes. */
  git: Schema.String,
  machine: MachineSchema,
  part: Schema.String,
  /** Measured on a busy or swapping machine (`--force`): never judged and never accepted. */
  noisy: Schema.Boolean,
  rows: Schema.Array(TimingRowSchema),
})
export type TimingsRecord = typeof TimingsRecordSchema.Type
export const decodeTimingsRecord = Schema.decodeUnknownResult(
  Schema.fromJsonString(TimingsRecordSchema),
)

const median = (values: readonly number[]): number => {
  const sorted = values.toSorted((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1
    ? (sorted[mid] ?? NaN)
    : ((sorted[mid - 1] ?? NaN) + (sorted[mid] ?? NaN)) / 2
}

/** Per stage, the median over `runs` (each stage on its own, so the stages need not add up). */
export const medianStages = (runs: readonly Stages[]): Stages | null => {
  if (runs.length === 0) return null
  const out = {} as Record<Stage, number>
  for (const key of STAGE_KEYS) out[key] = median(runs.map((r) => r[key]))
  return out
}

/** The PRD's performance target: a 200,000-element linear static study in under 60 s. */
export const TARGET = { elements: 200_000, seconds: 60 } as const

const s = (ms: number): string => (ms / 1000).toFixed(1)

export const TIMINGS_START = "<!-- timings:start -->"
export const TIMINGS_END = "<!-- timings:end -->"

const row = (cells: readonly string[]) => `| ${cells.join(" | ")} |`

/**
 * The stage that holds a run over the target and by how much it would have to shrink for the run
 * to meet it, or null when the run meets it.
 */
export const gapOf = (stages: Stages): { stage: Stage; overMs: number } | null => {
  const overMs = stages.totalMs - TARGET.seconds * 1000
  if (overMs <= 0) return null
  const parts = STAGE_KEYS.filter((k) => k !== "totalMs")
  const stage = parts.reduce((a, b) => (stages[b] > stages[a] ? b : a))
  return { stage, overMs }
}

export const STAGE_NAMES: Record<Stage, string> = {
  importMs: "import",
  meshMs: "mesh",
  deckWriteMs: "deck write",
  ccxMs: "ccx solve",
  readMs: "result read",
  otherSolveMs: "other solve work",
  resolveMs: "singularity re-solve",
  summaryMs: "summary and checks",
  totalMs: "total",
}

const loadText = (loads: readonly Load[]): string =>
  loads
    .map(
      (l) =>
        `${l.start.toFixed(1)}→${l.peak.toFixed(1)}${l.swappedMb === null || l.swappedMb === 0 ? "" : ` (${l.swappedMb} MB swapped)`}`,
    )
    .join(", ")

/** The timings section of REPORT.md, between its markers. */
export const timingsMarkdown = (record: TimingsRecord): string => {
  const { machine } = record
  const lines = [
    TIMINGS_START,
    "",
    "## Timings by stage",
    "",
    `Generated by \`bun run bench:timings\` on ${record.generatedAt.slice(0, 10)} at ${record.git} (${machine.platform}, ${machine.cpu}, ${machine.cores} cores, ${machine.memoryGb} GB). One study, ${record.part}: steel, fixed by its two base holes, 2 kN down on the top face, solved through the product (\`geometry.import\`, \`mesh.set\`, \`study.run\`) with each ccx build: the conda-forge one, which has no PaStiX, and the PaStiX one from \`scripts/build-ccx-pastix.sh\`. The solver column is what the product chose (\`chooseSolver\`). Each row is the median per stage of its measurements, in seconds of wall time. Deck write, ccx and read are the first solve's (from \`job.timings.json\`, which every solve writes); the re-solve column is the whole singularity check. Load is each measurement's 1-minute load average at its start and its peak.${record.noisy ? " **Noisy**: measured on a busy or swapping machine (`--force`), so the numbers are pessimistic and the gate does not judge them." : ""}`,
    "",
    row([
      "Build",
      "Elements",
      "Nodes",
      "Solver",
      "Runs",
      "Import",
      "Mesh",
      "Deck write",
      "ccx solve",
      "Result read",
      "Other",
      "Re-solve",
      "Summary and checks",
      "Total",
      "Longest stall",
      "Load",
    ]),
    row(["---", "---:", "---:", "---", ...Array.from({ length: 11 }, () => "---:"), "---"]),
  ]
  for (const r of record.rows) {
    const first = r.measurements[0]
    const loads = loadText(r.measurements.map((m) => m.load))
    if (first === undefined || r.median === null) {
      lines.push(
        row([
          r.build,
          `≈ ${r.target}`,
          "–",
          `**failed**: ${r.failures.join("; ").replaceAll("|", "\\|")}`,
          ...Array.from({ length: 11 }, () => "–"),
          loads,
        ]),
      )
      continue
    }
    const m = r.median
    const stall = Math.max(...r.measurements.map((x) => x.longestStallMs))
    lines.push(
      row([
        r.build,
        String(first.elements),
        String(first.nodes),
        first.solver,
        String(r.measurements.length),
        s(m.importMs),
        s(m.meshMs),
        s(m.deckWriteMs),
        s(m.ccxMs),
        s(m.readMs),
        s(m.otherSolveMs),
        first.resolve === null
          ? s(m.resolveMs)
          : `${s(m.resolveMs)} (${first.resolve.elements} el., ${first.resolve.solver})`,
        s(m.summaryMs),
        `**${s(m.totalMs)}**`,
        s(stall),
        loads,
      ]),
    )
  }
  return [...lines, "", ...targetLines(record), "", TIMINGS_END].join("\n")
}

/** Whether the PRD target is met, per build, at the size nearest 200k elements. */
const targetLines = (record: TimingsRecord): string[] =>
  CCX_BUILDS.flatMap((build) => {
    const nearest = record.rows
      .filter((r) => r.build === build && r.median !== null)
      .toSorted(
        (a, b) => Math.abs(a.target - TARGET.elements) - Math.abs(b.target - TARGET.elements),
      )[0]
    const stages = nearest?.median
    const elements = nearest?.measurements[0]?.elements
    if (stages === undefined || stages === null || elements === undefined) return []
    const gap = gapOf(stages)
    const head = `- **${build}**, ${elements} elements: ${s(stages.totalMs)} s against the PRD's ${TARGET.seconds} s`
    return [
      gap === null
        ? `${head}: met.`
        : `${head}: not met, ${s(gap.overMs)} s over; the largest stage is ${STAGE_NAMES[gap.stage]} (${s(stages[gap.stage])} s).`,
    ]
  })
