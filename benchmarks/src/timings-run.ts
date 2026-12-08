import { execFileSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs"
import { availableParallelism, loadavg } from "node:os"
import { join, resolve } from "node:path"
import type { RunStage } from "@loadpath/contracts"
import { type ToolPaths, createSession, resolveTools } from "@loadpath/server"
import { checkoutOf, currentOs } from "@loadpath/tools"
import { TIMINGS_FILE } from "@loadpath/solver-calculix"
import { Result } from "effect"
import { BENCH_AUTHOR } from "./run.ts"
import { staticSummaryOf } from "./study-answer.ts"
import {
  type CcxBuild,
  type Load,
  type Mark,
  type SolveTimings,
  type TimingRun,
  decodeSolveTimings,
  splitResolve,
  splitStages,
} from "./timings.ts"

/*
 * Drives `bun run bench --timings`: one study per ccx build and mesh size, through a fresh session
 * each (geometry.import, the setup commands, mesh.set, study.run). Stage boundaries come from the
 * run's progress events; the first solve's deck, ccx and read times from the TIMINGS_FILE it
 * writes. Measurements run one at a time, each after the machine's load has settled.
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

/** Where each build's ccx lives in a dev checkout (scripts/setup-tools.sh). */
const CCX: Record<CcxBuild, string> = {
  spooles: join(checkoutOf(REPO).tools, "env", "bin", "ccx"),
  pastix: join(checkoutOf(REPO).tools, "ccx-pastix", "bin", "ccx"),
}

const toolsFor = (build: CcxBuild): ToolPaths | string => {
  const ccx = CCX[build]
  if (!existsSync(ccx))
    return `no ${build} ccx at ${ccx} (scripts/setup-tools.sh${build === "pastix" ? " --with-pastix" : ""})`
  return { ...resolveTools(), ccx }
}

/**
 * A measurement starts once the 1-minute load leaves room for ccx's 8 threads (at most 60 % of the
 * cores) and nothing is being swapped out, or after waiting `maxWaitMs`. One that started loaded
 * or swapped during the run is taken again: on a shared machine both turn a 20 s solve into minutes.
 */
const QUIET_LOAD = Math.round(0.6 * availableParallelism())
/** More swapped out than this during a run makes it a measurement of the swap, not of Loadpath. */
const SWAP_LIMIT_MB = 200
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

const quiet = async (): Promise<boolean> => {
  if ((loadavg()[0] ?? 0) > QUIET_LOAD) return false
  const before = swappedOutMb()
  await sleep(10_000)
  const after = swappedOutMb()
  return before === null || after === null || after - before < 10
}

const waitForQuiet = async (maxWaitMs: number, log: (line: string) => void): Promise<boolean> => {
  const started = performance.now()
  let said = false
  while (!(await quiet())) {
    if (performance.now() - started > maxWaitMs) return false
    if (!said)
      log(
        `  waiting for the load (${(loadavg()[0] ?? 0).toFixed(1)}) to fall below ${QUIET_LOAD} and swapping to stop…`,
      )
    said = true
    await sleep(15_000)
  }
  return true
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

const clean = (load: Load): boolean =>
  load.start <= QUIET_LOAD && (load.swappedMb ?? 0) <= SWAP_LIMIT_MB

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

const measureOnce = async (
  build: CcxBuild,
  target: number,
  meshSize: string,
  dir: string,
): Promise<TimingRun["outcome"]> => {
  const started = performance.now()
  const seconds = () => (performance.now() - started) / 1000
  const fail = (failure: string) => ({ ok: false as const, failure, seconds: seconds() })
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
    return {
      ok: true,
      nodes: first.nodes,
      elements: first.elements,
      solver: first.solver,
      stages,
      resolve: second === null ? null : splitResolve(marks, second),
    }
  } finally {
    unsubscribe()
    // Meshes and results of a 500k-element run take gigabytes; nothing here is read again.
    rmSync(dir, { recursive: true, force: true })
  }
}

/** Measure every build at every size, one at a time; re-measure once a run that was not clean. */
export const runTimings = async (
  runsDir: string,
  log: (line: string) => void,
  options: { readonly builds: readonly CcxBuild[]; readonly targets: readonly number[] },
): Promise<TimingRun[]> => {
  const runs: TimingRun[] = []
  for (const build of options.builds) {
    for (const { target, meshSize } of TIMING_SIZES.filter((t) =>
      options.targets.includes(t.target),
    )) {
      const dir = join(runsDir, "timings", `${build}-${target}`)
      let attempts = 0
      let measured: { value: TimingRun["outcome"]; load: Load } | null = null
      while (attempts < 2) {
        attempts += 1
        await waitForQuiet(15 * 60_000, log)
        log(`  ${build}, ≈ ${target} elements (${meshSize}), attempt ${attempts}…`)
        measured = await withLoad(() => measureOnce(build, target, meshSize, dir))
        if (clean(measured.load) || !measured.value.ok) break
      }
      if (measured === null) continue
      const { value, load } = measured
      log(
        value.ok
          ? `    ${value.elements} elements, ${value.solver}: ${(value.stages.totalMs / 1000).toFixed(1)} s; ${Object.entries(
              value.stages,
            )
              .map(([k, ms]) => `${k.replace(/Ms$/, "")} ${(ms / 1000).toFixed(1)}`)
              .join(
                ", ",
              )} (load ${load.start.toFixed(1)} → ${load.peak.toFixed(1)}, ${load.swappedMb ?? "?"} MB swapped out)`
          : `    failed: ${value.failure}`,
      )
      runs.push({ build, meshSize, target, load, attempts, outcome: value })
    }
  }
  return runs
}
