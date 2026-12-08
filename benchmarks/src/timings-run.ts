import { execFileSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { availableParallelism, cpus, loadavg, totalmem } from "node:os"
import { join, resolve } from "node:path"
import type { RunStage } from "@loadpath/contracts"
import { type ToolPaths, createSession, resolveTools } from "@loadpath/server"
import { currentOs, toolsRoot } from "@loadpath/tools"
import { TIMINGS_FILE, topClusterCores } from "@loadpath/solver-calculix"
import { Result } from "effect"
import { BENCH_AUTHOR } from "./run.ts"
import { staticSummaryOf } from "./study-answer.ts"
import { type QuietReading, quietRefusal } from "./timings-gate.ts"
import {
  type CcxBuild,
  type Load,
  type Machine,
  type Mark,
  type Measurement,
  type SolveTimings,
  type TimingRow,
  decodeSolveTimings,
  longestStallMs,
  medianStages,
  splitResolve,
  splitStages,
} from "./timings.ts"

/*
 * Drives `bun run bench:timings`: studies per ccx build and mesh size, each through a fresh session
 * (geometry.import, the setup commands, mesh.set, study.run). Stage boundaries come from the run's
 * progress events; the first solve's deck, ccx and read times from the TIMINGS_FILE it writes.
 * Measurements run one at a time, and only on a quiet machine unless forced (timings-gate.ts).
 */

const REPO = resolve(import.meta.dirname, "..", "..")

export const PART = "l-bracket.step"

/** Mesh sizes for about 50k, 200k and 500k elements of the bracket (Gmsh 4.15, order 2). */
export const TIMING_SIZES: readonly { readonly target: number; readonly meshSize: string }[] = [
  { target: 50_000, meshSize: "1.25 mm" },
  { target: 200_000, meshSize: "0.75 mm" },
  { target: 500_000, meshSize: "0.55 mm" },
]

/** The setup of the eval task bracket-singularity: its sharp corner and bolt edges need the check. */
const SETUP = [
  { cmd: "geometry.import", path: PART },
  { cmd: "material.assign", material: "steel-a36" },
  {
    cmd: "support.add",
    kind: "fixed",
    target: { query: { kind: "hole", normal: "+Z" } },
    name: "Bolts",
  },
  { cmd: "load.add", kind: "force", target: "face.top", value: "2 kN", direction: "-Z" },
] as const

/** Where each build's ccx lives under the tools root (scripts/setup-tools.sh); a worktree finds its checkout's. */
const CCX: Record<CcxBuild, readonly string[]> = {
  spooles: ["env", "bin", "ccx"],
  pastix: ["ccx-pastix", "bin", "ccx"],
}

const toolsFor = (build: CcxBuild): ToolPaths | string => {
  const ccx = join(toolsRoot(process.env) ?? REPO, ".tools", ...CCX[build])
  if (!existsSync(ccx))
    return `no ${build} ccx at ${ccx} (scripts/setup-tools.sh${build === "pastix" ? " --with-pastix" : ""})`
  return { ...resolveTools(), ccx }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** MB swapped out since boot (macOS `vm_stat`), or null where that is not available. */
const swappedOutMb = (): number | null => {
  if (currentOs().name !== "darwin") return null
  try {
    const text = execFileSync("vm_stat", { encoding: "utf8" })
    const page = Number(/page size of (\d+) bytes/.exec(text)?.[1] ?? NaN)
    const outs = Number(/Swapouts:\s+(\d+)/.exec(text)?.[1] ?? NaN)
    return Number.isFinite(page * outs) ? (page * outs) / 2 ** 20 : null
  } catch {
    return null
  }
}

/** The 1-minute load now and what was swapped out over the next 10 s. */
export const readQuiet = async (): Promise<QuietReading> => {
  const before = swappedOutMb()
  await sleep(10_000)
  const after = swappedOutMb()
  return {
    load: loadavg()[0] ?? 0,
    swappingMb: before === null || after === null ? null : Math.round(after - before),
  }
}

/** This machine, as the record states it. */
export const thisMachine = (): Machine => {
  let topCores: number | null = null
  if (currentOs().name === "darwin") {
    try {
      topCores = topClusterCores(execFileSync("sysctl", ["-a"], { encoding: "utf8" }))
    } catch {
      topCores = null
    }
  }
  return {
    platform: `${currentOs().name}-${process.arch}`,
    cpu: cpus()[0]?.model ?? "unknown",
    cores: availableParallelism(),
    topCores,
    memoryGb: Math.round(totalmem() / 2 ** 30),
  }
}

/** Run `work` while sampling the 1-minute load every 2 s and counting what was swapped out. */
const withLoad = async <A>(work: () => Promise<A>): Promise<{ value: A; load: Load }> => {
  const start = loadavg()[0] ?? 0
  const swapBefore = swappedOutMb()
  let peak = start
  const sampler = setInterval(() => (peak = Math.max(peak, loadavg()[0] ?? 0)), 2000)
  try {
    const value = await work()
    const swapAfter = swappedOutMb()
    const swappedMb =
      swapBefore === null || swapAfter === null ? null : Math.round(swapAfter - swapBefore)
    return { value, load: { start, peak, swappedMb } }
  } finally {
    clearInterval(sampler)
  }
}

const readSolveTimings = (dir: string): SolveTimings | null => {
  const path = join(dir, TIMINGS_FILE)
  if (!existsSync(path)) return null
  const decoded = decodeSolveTimings(readFileSync(path, "utf8"))
  return Result.isSuccess(decoded) ? decoded.success : null
}

/** The scratch folder of the session's one study.run (`run-<n>`; other jobs number theirs too). */
const runFolder = (scratch: string): string | null => {
  const runs = readdirSync(scratch).filter((d) => /^run-\d+$/.test(d))
  return runs.length === 1 && runs[0] !== undefined ? join(scratch, runs[0]) : null
}

type Measured = Omit<Measurement, "load"> | { readonly failure: string }

const fail = (failure: string): Measured => ({ failure })

const measureOnce = async (
  build: CcxBuild,
  meshSize: string,
  dir: string,
  keepIn: string | null,
): Promise<Measured> => {
  const tools = toolsFor(build)
  if (typeof tools === "string") return fail(tools)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  copyFileSync(join(REPO, "examples", PART), join(dir, PART))
  const scratch = join(dir, "scratch")
  const session = createSession({ workDir: dir, scratchDir: scratch, tools })
  const marks: Mark[] = []
  let runStart = 0
  const unsubscribe = session.subscribe((event) => {
    if (event.type !== "run.progress") return
    const stage: RunStage = event.progress.stage
    marks.push({ stage, within: event.progress.withinStage, atMs: performance.now() - runStart })
  })
  try {
    const importStart = performance.now()
    let importMs = 0
    for (const command of [...SETUP, { cmd: "mesh.set", size: meshSize }]) {
      const done = await session.execute(command, BENCH_AUTHOR)
      if (!done.ok) return fail(`${command.cmd}: ${done.error.code}: ${done.error.message}`)
      if (command.cmd === "geometry.import") importMs = performance.now() - importStart
    }
    runStart = performance.now()
    const ran = await session.execute({ cmd: "study.run" }, BENCH_AUTHOR)
    const runMs = performance.now() - runStart
    if (!ran.ok) return fail(`study.run: ${ran.error.code}: ${ran.error.message}`)
    const answered = staticSummaryOf(ran.value)
    if (!answered.ok) return fail(answered.failure)
    const folder = runFolder(scratch)
    if (folder === null) return fail(`no single run-<n> folder in ${scratch}`)
    const first = readSolveTimings(join(folder, "pass1"))
    if (first === null) return fail(`no ${TIMINGS_FILE} from the first solve in ${folder}`)
    const stages = splitStages(importMs, runMs, marks, first)
    if (typeof stages === "string") return fail(stages)
    const second = readSolveTimings(join(folder, "pass2"))
    if (keepIn !== null) {
      // The decks, for timing ccx alone (thread and solver sweeps) without meshing again.
      mkdirSync(keepIn, { recursive: true })
      for (const pass of ["pass1", "pass2"]) {
        const deck = join(folder, pass, "job.inp")
        if (existsSync(deck)) copyFileSync(deck, join(keepIn, `${build}-${pass}.inp`))
      }
    }
    const { summary } = answered
    const equilibrium = summary.quality.checks.find((c) => c.id === "equilibrium")
    return {
      nodes: first.nodes,
      elements: first.elements,
      solver: first.solver,
      stages,
      resolve: second === null ? null : splitResolve(marks, second),
      answer: {
        verdict: summary.verdict.outcome,
        peakMpa: summary.peaks.vonMises.value,
        trusted: summary.peaks.vonMises.trusted,
        equilibriumPct: equilibrium?.value ?? null,
      },
      longestStallMs: longestStallMs(marks, runMs),
    }
  } finally {
    unsubscribe()
    // Meshes and results of a 500k-element run take gigabytes; nothing here is read again.
    rmSync(dir, { recursive: true, force: true })
  }
}

export interface TimingOptions {
  readonly builds: readonly CcxBuild[]
  readonly targets: readonly number[]
  /** Measurements per build and size; the row records each stage's median. */
  readonly runs: number
  /** Measure even on a busy or swapping machine; the record is then marked noisy. */
  readonly force: boolean
  /** Keep each build's first decks here. */
  readonly keepDecksIn: string | null
}

export type TimingOutcome =
  { readonly refused: string } | { readonly rows: readonly TimingRow[]; readonly noisy: boolean }

/**
 * Measure every build at every size `runs` times, one at a time. Before each measurement the
 * machine must be quiet (`quietRefusal`); otherwise this refuses, or with `force` measures and
 * marks the record noisy. A measurement that swapped also makes it noisy.
 */
export const runTimings = async (
  runsDir: string,
  log: (line: string) => void,
  options: TimingOptions,
): Promise<TimingOutcome> => {
  const rows: TimingRow[] = []
  let noisy = false
  for (const build of options.builds) {
    for (const { target, meshSize } of TIMING_SIZES.filter((t) =>
      options.targets.includes(t.target),
    )) {
      const dir = join(runsDir, "timings", `${build}-${target}`)
      const measurements: Measurement[] = []
      const failures: string[] = []
      for (let n = 1; n <= options.runs; n++) {
        const refusal = quietRefusal(await readQuiet())
        if (refusal !== null) {
          if (!options.force) return { refused: refusal }
          noisy = true
          log(`  measuring anyway (--force): ${refusal}`)
        }
        log(`  ${build}, ≈ ${target} elements (${meshSize}), run ${n} of ${options.runs}…`)
        const { value, load } = await withLoad(() =>
          measureOnce(build, meshSize, dir, n === 1 ? options.keepDecksIn : null),
        )
        if ((load.swappedMb ?? 0) > 0) noisy = true
        if ("failure" in value) {
          log(`    failed: ${value.failure}`)
          failures.push(value.failure)
          continue
        }
        measurements.push({ ...value, load })
        log(
          `    ${value.elements} elements, ${value.solver}: ${(value.stages.totalMs / 1000).toFixed(1)} s; ${Object.entries(
            value.stages,
          )
            .map(([k, ms]) => `${k.replace(/Ms$/, "")} ${(ms / 1000).toFixed(1)}`)
            .join(
              ", ",
            )} (load ${load.start.toFixed(1)} → ${load.peak.toFixed(1)}, ${load.swappedMb ?? "?"} MB swapped out)`,
        )
      }
      rows.push({
        build,
        target,
        meshSize,
        measurements,
        failures,
        median: medianStages(measurements.map((m) => m.stages)),
      })
    }
  }
  return { rows, noisy }
}
