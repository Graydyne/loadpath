import { execFile } from "node:child_process"
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Effect } from "effect"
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

/** Whether `ccx` solves the probe deck with `solver`: exit 0, no *ERROR, a finite result. */
const solves = (ccx: string, solver: LinearSolver): Promise<boolean> =>
  mkdtemp(join(tmpdir(), "loadpath-ccx-probe-")).then(async (dir) => {
    try {
      await writeFile(join(dir, "probe.inp"), probeDeck(solver))
      const log = await new Promise<string | null>((resolve) => {
        execFile(
          ccx,
          ["-i", "probe"],
          {
            cwd: dir,
            timeout: 30_000,
            killSignal: "SIGKILL",
            env: { ...process.env, OMP_NUM_THREADS: "1" },
          },
          (error, stdout, stderr) => resolve(error === null ? stdout + stderr : null),
        )
      })
      if (log === null || log.includes("*ERROR")) return false
      const uz = apexUz(await readFile(join(dir, "probe.dat"), "utf8").catch(() => ""))
      return Number.isFinite(uz) && uz < 0
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

const cache = new Map<string, Promise<ReadonlySet<LinearSolver>>>()

/**
 * The linear solvers a ccx binary can run, found by solving a one-element deck with each (about
 * 50 ms, once per binary: cached by path, size and modification time). An unlinked solver makes
 * ccx print "*ERROR ... library is not linked", so no version string is parsed. Uninterruptible:
 * a cancelled caller waits for the probes to exit (each is killed after 30 s), so no ccx is left
 * running or unreaped.
 */
export const ccxSolvers = (ccx: string): Effect.Effect<ReadonlySet<LinearSolver>> =>
  Effect.uninterruptible(Effect.promise(() => probeOnce(ccx)))

const probeOnce = async (ccx: string): Promise<ReadonlySet<LinearSolver>> => {
  const info = await stat(ccx).catch(() => null)
  if (info === null) return new Set<LinearSolver>()
  const key = `${ccx}\0${info.size}\0${info.mtimeMs}`
  let found = cache.get(key)
  if (found === undefined) {
    const all = Object.keys(KEYWORDS) as LinearSolver[]
    found = Promise.all(all.map((s) => solves(ccx, s))).then(
      (ok) => new Set(all.filter((_, i) => ok[i])),
    )
    cache.set(key, found)
  }
  return found
}
