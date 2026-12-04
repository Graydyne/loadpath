import { execFileSync } from "node:child_process"

/*
 * A benchmark-only cap on meshing time. The product allows a mesh 900 s; for a baseline of known
 * meshing failures that is hours of waiting, so `bench:simjeb --mesh-limit S` kills this process's
 * own mesh helpers once one has run S seconds and reports a timeout. It only ever kills
 * descendants of this process, and needs one bracket in flight so a helper belongs to one study.
 */

export const MESH_HELPER = "mesh_step.py"

export interface ProcessRow {
  readonly pid: number
  readonly ppid: number
  readonly command: string
}

/** Rows of `ps -axo pid=,ppid=,command=`. */
export const parsePs = (text: string): ProcessRow[] =>
  text.split("\n").flatMap((line) => {
    const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line)
    return m === null ? [] : [{ pid: Number(m[1]), ppid: Number(m[2]), command: m[3] ?? "" }]
  })

/** Pids of processes below `root` (at any depth) whose command runs `script`. */
export const descendantsRunning = (
  rows: readonly ProcessRow[],
  root: number,
  script: string,
): number[] => {
  const children = new Map<number, ProcessRow[]>()
  for (const row of rows) children.set(row.ppid, [...(children.get(row.ppid) ?? []), row])
  const found: number[] = []
  const queue = [root]
  for (let pid = queue.shift(); pid !== undefined; pid = queue.shift()) {
    for (const child of children.get(pid) ?? []) {
      if (child.command.includes(script)) found.push(child.pid)
      queue.push(child.pid)
    }
  }
  return found
}

/**
 * Every process on the machine, or null when `ps` fails this tick (the watchdog tries again next
 * second rather than crash the run). Other programs' command lines can be long, hence the buffer.
 */
const processTable = (): ProcessRow[] | null => {
  try {
    return parsePs(
      execFileSync("ps", ["-axo", "pid=,ppid=,command="], {
        encoding: "utf8",
        maxBuffer: 256 * 1024 * 1024,
      }),
    )
  } catch {
    return null
  }
}

/** The failure a capped study reports; `stage` reads it as a mesh failure. */
export const meshLimitFailure = (limitSeconds: number): string =>
  `study.run: MeshTimeout: meshing ran over ${limitSeconds} s (the benchmark's --mesh-limit)`

/**
 * Run `study` (a study.run), killing any of this process's mesh helpers that has run
 * `limitSeconds`.
 * Rejects with `meshLimitFailure` when it had to; otherwise settles as `study` does.
 */
export const withMeshLimit = async <A>(
  limitSeconds: number | null,
  study: () => Promise<A>,
): Promise<A> => {
  if (limitSeconds === null) return study()
  // A study can mesh more than once (adaptive refinement remeshes between solves), so each helper
  // is timed from when the watchdog first sees it, to within its one-second tick.
  const firstSeen = new Map<number, number>()
  let capped = false
  const watchdog = setInterval(() => {
    const now = performance.now()
    const rows = processTable()
    if (rows === null) return
    for (const pid of descendantsRunning(rows, process.pid, MESH_HELPER)) {
      const seen = firstSeen.get(pid) ?? now
      firstSeen.set(pid, seen)
      if ((now - seen) / 1000 < limitSeconds) continue
      capped = true
      process.kill(pid, "SIGKILL")
    }
  }, 1000)
  try {
    const result = await study()
    if (capped) throw new Error(meshLimitFailure(limitSeconds))
    return result
  } catch (error) {
    throw capped ? new Error(meshLimitFailure(limitSeconds)) : error
  } finally {
    clearInterval(watchdog)
  }
}
