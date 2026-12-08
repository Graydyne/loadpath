import type { RunStage } from "@loadpath/contracts"
import { Schema } from "effect"

/*
 * `bun run bench --timings`: where the time of a study goes, stage by stage, at three mesh sizes and
 * with each ccx build. This file is the pure part: splitting a run's progress marks and the
 * solver's own timings into stages, and the report table. timings-run.ts drives the product.
 */

/** The ccx builds measured: scripts/build-ccx-pastix.sh's and the conda-forge one (SPOOLES only). */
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
export interface Stages {
  readonly importMs: number
  /** Check, mesh and map the setup onto the mesh, up to the first solve. */
  readonly meshMs: number
  readonly deckWriteMs: number
  /** The ccx process: assembly, factorisation, stress recovery. */
  readonly ccxMs: number
  /** Reading and parsing the .frd and .dat files. */
  readonly readMs: number
  /** The rest of the first solve: constraint and load compilation, von Mises and principals. */
  readonly otherSolveMs: number
  /** The singularity check: finding hot spots, the refined mesh and its solve. 0 without spots. */
  readonly resolveMs: number
  /** Skin, extremes, quality checks and the summary. */
  readonly summaryMs: number
  readonly totalMs: number
}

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

/** The singularity re-solve's own split, when there was one. */
export interface Resolve {
  /** Hot-spot search and the check's mesh (all of its attempts). */
  readonly meshMs: number
  /** How many times the check meshed: past its node budget it drops a spot and meshes again. */
  readonly meshAttempts: number
  readonly solveMs: number
  readonly nodes: number
  readonly elements: number
  readonly solver: string
}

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
export interface Load {
  readonly start: number
  readonly peak: number
  /** MB the machine swapped out during the run (macOS); null where it cannot be read. */
  readonly swappedMb: number | null
}

export interface TimingRun {
  readonly build: CcxBuild
  /** The mesh size asked for (mesh.set). */
  readonly meshSize: string
  /** The element count the size aims at (the row's label). */
  readonly target: number
  readonly load: Load
  /** How many times this measurement was taken; the last one is reported. */
  readonly attempts: number
  readonly outcome:
    | {
        readonly ok: true
        readonly nodes: number
        readonly elements: number
        readonly solver: string
        readonly stages: Stages
        readonly resolve: Resolve | null
      }
    | { readonly ok: false; readonly failure: string; readonly seconds: number }
}

export interface TimingsReport {
  readonly generatedAt: string
  readonly platform: string
  readonly cores: number
  readonly memoryGb: number
  readonly part: string
  readonly runs: readonly TimingRun[]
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
export const gapOf = (stages: Stages): { stage: keyof Stages; overMs: number } | null => {
  const overMs = stages.totalMs - TARGET.seconds * 1000
  if (overMs <= 0) return null
  const parts = (Object.keys(stages) as (keyof Stages)[]).filter((k) => k !== "totalMs")
  const stage = parts.reduce((a, b) => (stages[b] > stages[a] ? b : a))
  return { stage, overMs }
}

const STAGE_NAMES: Record<keyof Stages, string> = {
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

/** The timings section of REPORT.md, between its markers. */
export const timingsMarkdown = (report: TimingsReport): string => {
  const lines = [
    TIMINGS_START,
    "",
    "## Timings by stage",
    "",
    `Generated by \`bun run bench --timings\` on ${report.generatedAt.slice(0, 10)} (${report.platform}, ${report.cores} cores, ${report.memoryGb} GB). One study, ${report.part}: steel, fixed by its two base holes, 2 kN down on the top face, solved through the product (\`geometry.import\`, \`mesh.set\`, \`study.run\`) with each ccx build: the conda-forge one, which has SPOOLES only, and the PaStiX one from \`scripts/build-ccx-pastix.sh\`. The solver column is what the product chose for that build and size (\`chooseSolver\`: the fastest one whose memory estimate fits in 60 % of RAM). Seconds of wall time; the stages add up to the total. Deck write, ccx and read are the first solve's (from \`job.timings.json\`, which every solve writes); the re-solve column is the whole singularity check, split in brackets into its mesh (hot-spot search included) and its solve. Load is the 1-minute load average at the start and its peak during the run, and what the machine swapped out meanwhile (other programs share it); a run that started above 60 % of the core count or swapped more than 200 MB was measured again.`,
    "",
    row([
      "Build",
      "Elements",
      "Nodes",
      "Solver",
      "Import",
      "Mesh",
      "Deck write",
      "ccx solve",
      "Result read",
      "Other",
      "Re-solve",
      "Summary and checks",
      "Total",
      "Load",
    ]),
    row([
      "---",
      ...Array.from({ length: 2 }, () => "---:"),
      "---",
      ...Array.from({ length: 10 }, () => "---:"),
    ]),
  ]
  for (const r of report.runs) {
    const swapped = r.load.swappedMb === null ? "" : `, ${r.load.swappedMb} MB swapped`
    const load = `${r.load.start.toFixed(1)} / ${r.load.peak.toFixed(1)}${swapped}`
    if (!r.outcome.ok) {
      lines.push(
        row([
          r.build,
          `≈ ${r.target}`,
          "–",
          `**failed** after ${r.outcome.seconds.toFixed(0)} s: ${r.outcome.failure.replaceAll("|", "\\|")}`,
          ...Array.from({ length: 9 }, () => "–"),
          load,
        ]),
      )
      continue
    }
    const { stages, resolve } = r.outcome
    lines.push(
      row([
        r.build,
        String(r.outcome.elements),
        String(r.outcome.nodes),
        r.outcome.solver,
        s(stages.importMs),
        s(stages.meshMs),
        s(stages.deckWriteMs),
        s(stages.ccxMs),
        s(stages.readMs),
        s(stages.otherSolveMs),
        resolve === null
          ? s(stages.resolveMs)
          : `${s(stages.resolveMs)} (${resolve.elements} el.: mesh ${s(resolve.meshMs)}${resolve.meshAttempts > 1 ? ` in ${resolve.meshAttempts} tries` : ""}, solve ${s(resolve.solveMs)})`,
        s(stages.summaryMs),
        `**${s(stages.totalMs)}**`,
        load,
      ]),
    )
  }
  return [...lines, "", ...targetLines(report), "", TIMINGS_END].join("\n")
}

/** Whether the PRD target is met, per build, at the size nearest 200k elements. */
const targetLines = (report: TimingsReport): string[] =>
  CCX_BUILDS.flatMap((build) => {
    const runs = report.runs.filter((r) => r.build === build && r.outcome.ok)
    const nearest = runs.toSorted(
      (a, b) =>
        Math.abs(elementsOf(a) - TARGET.elements) - Math.abs(elementsOf(b) - TARGET.elements),
    )[0]
    if (nearest === undefined || !nearest.outcome.ok) return []
    const { stages, elements } = nearest.outcome
    const gap = gapOf(stages)
    const head = `- **${build}**, ${elements} elements: ${s(stages.totalMs)} s against the PRD's ${TARGET.seconds} s`
    return [
      gap === null
        ? `${head}: met.`
        : `${head}: not met, ${s(gap.overMs)} s over; the largest stage is ${STAGE_NAMES[gap.stage]} (${s(stages[gap.stage])} s).`,
    ]
  })

const elementsOf = (r: TimingRun): number => (r.outcome.ok ? r.outcome.elements : Infinity)
