import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { tempDirScoped } from "@loadpath/temp"
import { runProcess } from "@loadpath/tools"
import { Effect, Option } from "effect"
import type { ChildProcessSpawner } from "effect/process"
import { binaryKey } from "./binary.ts"
import type { LinearSolver } from "./types.ts"

const KEYWORDS: Record<LinearSolver, string> = {
  pastix: "PASTIX",
  spooles: "SPOOLES",
  "iterative-scaling": "ITERATIVE SCALING",
}

/** One C3D10 element, base held, apex pulled down: a solver that is linked solves it in ms. */
const probeDeck = (solver: LinearSolver): string =>
  [
    "*NODE, NSET=NALL",
    "1, 0, 0, 0",
    "2, 1, 0, 0",
    "3, 0, 1, 0",
    "4, 0, 0, 1",
    "5, 0.5, 0, 0",
    "6, 0.5, 0.5, 0",
    "7, 0, 0.5, 0",
    "8, 0, 0, 0.5",
    "9, 0.5, 0, 0.5",
    "10, 0, 0.5, 0.5",
    "*ELEMENT, TYPE=C3D10, ELSET=EALL",
    "1, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10",
    "*MATERIAL, NAME=M",
    "*ELASTIC",
    "1000, 0.3",
    "*SOLID SECTION, ELSET=EALL, MATERIAL=M",
    "*BOUNDARY",
    "1, 1, 3, 0",
    "2, 1, 3, 0",
    "3, 1, 3, 0",
    "5, 1, 3, 0",
    "6, 1, 3, 0",
    "7, 1, 3, 0",
    "*STEP",
    `*STATIC, SOLVER=${KEYWORDS[solver]}`,
    "*CLOAD",
    "4, 3, -1",
    "*NODE PRINT, NSET=NALL",
    "U",
    "*END STEP",
    "",
  ].join("\n")

/** The apex's vertical displacement in a .dat file, or NaN. */
const apexUz = (dat: string): number => {
  const line = dat.split("\n").find((l) => /^\s*4\s+\S+\s+\S+\s+\S+\s*$/.test(l))
  return Number(line?.trim().split(/\s+/)[3] ?? NaN)
}

/**
 * Whether `ccx` solves the probe deck with `solver`: exit 0, no *ERROR, a finite result. Null when
 * ccx did not run to the end (it could not start, or was killed after 30 s on a loaded machine).
 */
const solves = (ccx: string, solver: LinearSolver) =>
  Effect.scoped(
    Effect.gen(function* () {
      const dir = yield* tempDirScoped("loadpath-ccx-probe-")
      yield* Effect.promise(() => writeFile(join(dir, "probe.inp"), probeDeck(solver)))
      const out = yield* runProcess(
        { command: ccx, args: ["-i", "probe"], cwd: dir, env: { OMP_NUM_THREADS: "1" } },
        { after: "30 seconds", onTimeout: () => "timeout" as const },
      ).pipe(Effect.option)
      if (Option.isNone(out)) return null
      const log = out.value.stdout + out.value.stderr
      if (out.value.exitCode !== 0 || log.includes("*ERROR")) return false
      const dat = yield* Effect.promise(() =>
        readFile(join(dir, "probe.dat"), "utf8").catch(() => ""),
      )
      const uz = apexUz(dat)
      return Number.isFinite(uz) && uz < 0
    }).pipe(Effect.orElseSucceed(() => null)),
  )

type Probe = Effect.Effect<
  ReadonlySet<LinearSolver>,
  never,
  ChildProcessSpawner.ChildProcessSpawner
>

/** The solvers that solved, and whether every probe ran to the end (only then is it kept). */
interface Probed {
  readonly solvers: ReadonlySet<LinearSolver>
  readonly complete: boolean
}

const cache = new Map<
  string,
  Effect.Effect<Probed, never, ChildProcessSpawner.ChildProcessSpawner>
>()

const probeAll = (ccx: string) => {
  const all = Object.keys(KEYWORDS) as LinearSolver[]
  return Effect.all(
    all.map((s) => solves(ccx, s)),
    { concurrency: "unbounded" },
  ).pipe(
    Effect.map((ok): Probed => ({
      solvers: new Set(all.filter((_, i) => ok[i] === true)),
      complete: ok.every((o) => o !== null),
    })),
  )
}

/**
 * The linear solvers a ccx binary can run, found by solving a one-element deck with each (about
 * 50 ms, once per binary: cached by path, size and modification time). An unlinked solver makes
 * ccx print "*ERROR ... library is not linked", so no version string is parsed. Uninterruptible,
 * so the cached answer is always complete; each probe is killed after 30 s, and an answer with a
 * probe that did not run to the end is not kept.
 */
export const ccxSolvers = (ccx: string): Probe =>
  Effect.uninterruptible(
    Effect.gen(function* () {
      const key = yield* binaryKey(ccx)
      if (key === null) return new Set<LinearSolver>()
      const cached = cache.get(key) ?? (yield* Effect.cached(probeAll(ccx)))
      cache.set(key, cached)
      const probed = yield* cached
      if (!probed.complete && cache.get(key) === cached) cache.delete(key)
      return probed.solvers
    }),
  )
