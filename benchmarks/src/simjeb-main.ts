import { writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { Result } from "effect"
import { acquireRunLock } from "./lock.ts"
import { type BracketRun, runBracket } from "./simjeb.ts"
import { SIMJEB, bracketIds, fetchBracket, sample } from "./simjeb-data.ts"

/*
 * `pnpm bench:simjeb`: the SimJEB cross-check on a sample of brackets (not part of `pnpm bench`:
 * a bracket takes minutes). Writes benchmarks/runs/simjeb/report.json; `--publish` also writes
 * benchmarks/SIMJEB.md.
 *
 *   --sample N        evenly spaced brackets from the 381 (default 20)
 *   --ids a,b         these bracket ids instead
 *   --mesh "3 mm"     mesh size (repeat for a convergence pair)
 *   --concurrency N   brackets in flight (default 2)
 */

const ROOT = resolve(import.meta.dirname, "..")
const { values } = parseArgs({
  options: {
    sample: { type: "string", default: "20" },
    ids: { type: "string" },
    mesh: { type: "string", multiple: true, default: ["3 mm"] },
    concurrency: { type: "string", default: "2" },
  },
})
const runsDir = join(ROOT, "runs")
const lock = acquireRunLock(runsDir)
if (Result.isFailure(lock)) {
  console.error(lock.failure)
  process.exit(2)
}
process.on("exit", lock.success)

const cacheDir = join(runsDir, "simjeb-data")
const ids =
  values.ids === undefined
    ? sample(await bracketIds(cacheDir), Number.parseInt(values.sample, 10))
    : values.ids.split(",").map(Number)
const log = (line: string) => process.stderr.write(`${line}\n`)
log(`SimJEB: ${ids.length} brackets (${ids.join(", ")}), mesh ${values.mesh.join(" then ")}`)

const runs: BracketRun[] = []
let next = 0
const worker = async () => {
  while (next < ids.length) {
    const id = ids[next++] ?? 0
    let files
    try {
      files = await fetchBracket(cacheDir, id)
    } catch (error) {
      log(`  ${id}: could not fetch: ${String(error)}`)
      runs.push({
        id,
        meshSize: "",
        failure: `fetch: ${String(error)}`,
        elements: null,
        cases: [],
        seconds: 0,
      })
      continue
    }
    for (const mesh of values.mesh) {
      const run = await runBracket(
        files,
        mesh,
        join(runsDir, "simjeb", String(id), mesh.replace(/\s+/g, "")),
      )
      runs.push(run)
      const cases = run.cases
        .map((c) =>
          c.failure !== null
            ? `${c.key} FAILED (${c.failure})`
            : `${c.key} disp ${(100 * (c.displacement?.error ?? NaN)).toFixed(2)}% stress median ${(100 * (c.stress?.median ?? NaN)).toFixed(1)}%`,
        )
        .join("; ")
      log(
        `  ${id} @ ${mesh}: ${run.failure ?? cases} (${run.elements ?? "–"} el., ${run.seconds.toFixed(0)} s)`,
      )
    }
  }
}
await Promise.all(Array.from({ length: Number.parseInt(values.concurrency, 10) || 1 }, worker))
writeFileSync(
  join(runsDir, "simjeb", "report.json"),
  `${JSON.stringify({ dataset: SIMJEB, ids, meshes: values.mesh, runs }, null, 2)}\n`,
)
log(`Wrote ${join(runsDir, "simjeb", "report.json")}`)
