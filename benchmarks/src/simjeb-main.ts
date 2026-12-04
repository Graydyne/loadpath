import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { format, resolveConfig } from "prettier"
import { withSimjebBlock } from "./report.ts"
import { bcError, displacementError, simjebMarkdown, stage, verdict } from "./simjeb-report.ts"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { exitOnSignals } from "@loadpath/tools"
import { Result } from "effect"
import { acquireRunLock } from "./lock.ts"
import { type BracketRun, type LoadCaseResult, type SimjebPart, runBracket } from "./simjeb.ts"
import { SIMJEB, bracketIds, fetchBracket, sample } from "./simjeb-data.ts"

/*
 * `pnpm bench:simjeb`: the SimJEB cross-check on a sample of brackets (not part of `pnpm bench`:
 * a bracket takes minutes). Writes benchmarks/runs/simjeb/report.json; `--publish` also writes
 * the SimJEB section of benchmarks/REPORT.md. It locks only its own folders, so `pnpm bench` can
 * run alongside; it takes the suite's lock just for the moment it rewrites REPORT.md.
 *
 *   --sample N        evenly spaced brackets from the 381 (default 20)
 *   --ids a,b         these bracket ids instead (results for other brackets from the last run of
 *                     the same --part are kept)
 *   --mesh "3 mm"     mesh size (repeat for a convergence pair)
 *   --concurrency N   brackets in flight (default 2)
 *   --threads N       threads for each CalculiX reference run (default 8)
 *   --part P          references: solve the CalculiX references on OptiStruct's meshes (cached
 *                     per bracket); loadpath: run Loadpath, references from that cache only;
 *                     both (default). The two parts lock different folders and can run at once.
 *   --mesh-limit S    kill a study's meshing after S seconds (default: the product's 900 s);
 *                     needs --concurrency 1, since the helpers it kills must belong to one study
 */

const ROOT = resolve(import.meta.dirname, "..")
const { values } = parseArgs({
  options: {
    sample: { type: "string", default: "20" },
    ids: { type: "string" },
    mesh: { type: "string", multiple: true, default: ["3 mm"] },
    concurrency: { type: "string", default: "2" },
    threads: { type: "string", default: "8" },
    part: { type: "string", default: "both" },
    "mesh-limit": { type: "string" },
    publish: { type: "boolean", default: false },
  },
})
const fail = (message: string): never => {
  console.error(message)
  process.exit(2)
}
const concurrency = Number(values.concurrency)
if (!Number.isInteger(concurrency) || concurrency < 1) fail("--concurrency must be a whole number")
const meshLimit = values["mesh-limit"] === undefined ? null : Number(values["mesh-limit"])
if (meshLimit !== null && !(meshLimit > 0)) fail("--mesh-limit must be a number of seconds")
if (meshLimit !== null && concurrency !== 1) fail("--mesh-limit needs --concurrency 1")
const PARTS: readonly SimjebPart[] = ["references", "loadpath", "both"]
const part =
  PARTS.find((p) => p === values.part) ?? fail(`--part must be one of ${PARTS.join(", ")}`)
if (part === "references" && values.publish)
  fail("--publish needs Loadpath results (--part loadpath or both)")
const threads = Number(values.threads)
if (!Number.isInteger(threads) || threads < 1) fail("--threads must be a whole number")

const runsDir = join(ROOT, "runs")
// references: the cache in simjeb-data; loadpath: its scratch folders in simjeb; both: both.
const lockDirs = {
  references: ["simjeb-data"],
  loadpath: ["simjeb"],
  both: ["simjeb-data", "simjeb"],
}[part]
for (const dir of lockDirs) {
  const lock = acquireRunLock(join(runsDir, dir))
  if (Result.isFailure(lock)) fail(lock.failure)
  else process.on("exit", lock.success)
}
// Ctrl-C, SIGTERM, SIGHUP: kill the mesher and solver of every bracket in flight, then exit.
exitOnSignals()

const cacheDir = join(runsDir, "simjeb-data")
const ids =
  values.ids === undefined
    ? sample(await bracketIds(cacheDir), Number.parseInt(values.sample, 10))
    : values.ids.split(",").map(Number)
const log = (line: string) => process.stderr.write(`${line}\n`)
log(`SimJEB: ${ids.length} brackets (${ids.join(", ")}), mesh ${values.mesh.join(" then ")}`)

const pct = (x: number | null) => (x === null ? "–" : `${(100 * x).toFixed(2)}%`)
const caseLine = (c: LoadCaseResult): string => {
  const bc = `BC check ${pct(bcError(c.peaks))}`
  if (!c.loadpath.ran) {
    return `${bc}; ${stage(c.loadpath.failure)} failed in ${c.loadpath.seconds.toFixed(0)} s: ${c.loadpath.failure}`
  }
  const s = c.loadpath.stress
  return `${bc}; vs C3D10 disp ${pct(displacementError(c))}, stress median ${pct(s?.median ?? null)} hotspot ${pct(s?.hotspot.error ?? null)}: ${verdict(c)} (${c.loadpath.seconds.toFixed(0)} s)`
}

// Runs of brackets this invocation does not redo stay, so one bracket can be rerun on its own.
const previousPath = join(runsDir, "simjeb", `report-${part}.json`)
const runs: BracketRun[] = existsSync(previousPath)
  ? (JSON.parse(readFileSync(previousPath, "utf8")) as { runs: BracketRun[] }).runs.filter(
      (r) => !ids.includes(r.id),
    )
  : []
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
        reference: {
          c3d4: { failure: "not fetched", seconds: 0 },
          c3d10: { failure: "not fetched", seconds: 0 },
        },
        failure: `fetch: ${String(error)}`,
        elements: null,
        importSeconds: null,
        cases: [],
        seconds: 0,
      })
      continue
    }
    for (const mesh of values.mesh) {
      const run = await runBracket(files, {
        meshSize: mesh,
        scratchDir: join(runsDir, "simjeb", String(id), mesh.replace(/\s+/g, "")),
        meshLimitSeconds: meshLimit,
        threads,
        part,
        onCase: (c) => log(`    ${id} @ ${mesh} ${c.key}: ${caseLine(c)}`),
      })
      runs.push(run)
      await writeResults()
      const { c3d4, c3d10 } = run.reference
      log(
        `  ${id} @ ${mesh}: ${run.failure ?? `${run.elements ?? "–"} elements`}; references C3D4 ${c3d4.failure ?? "ok"} (${c3d4.seconds.toFixed(0)} s), C3D10 ${c3d10.failure ?? "ok"} (${c3d10.seconds.toFixed(0)} s); ${run.seconds.toFixed(0)} s`,
      )
    }
  }
}
/** report-<part>.json, and with --publish the SimJEB section of REPORT.md: after every bracket. */
async function writeResults(): Promise<void> {
  mkdirSync(join(runsDir, "simjeb"), { recursive: true })
  writeFileSync(
    join(runsDir, "simjeb", `report-${part}.json`),
    `${JSON.stringify({ dataset: SIMJEB, ids, meshes: values.mesh, runs }, null, 2)}\n`,
  )
  if (!values.publish) return
  // REPORT.md is also rewritten by `pnpm bench`: hold its lock for the read-modify-write.
  let suiteLock = acquireRunLock(runsDir)
  for (let waited = 0; Result.isFailure(suiteLock) && waited < 600; waited += 5) {
    await new Promise((r) => setTimeout(r, 5000))
    suiteLock = acquireRunLock(runsDir)
  }
  if (Result.isFailure(suiteLock)) {
    log(`${suiteLock.failure}; REPORT.md not updated this time`)
    return
  }
  const reportPath = join(ROOT, "REPORT.md")
  const current = existsSync(reportPath)
    ? readFileSync(reportPath, "utf8")
    : "# Loadpath verification report\n"
  // Brackets Loadpath has not run yet still get their reference lines (BC check, C3D10).
  const referencesPath = join(runsDir, "simjeb", "report-references.json")
  const referenceOnly = existsSync(referencesPath)
    ? (JSON.parse(readFileSync(referencesPath, "utf8")) as { runs: BracketRun[] }).runs.filter(
        (r) => !runs.some((ran) => ran.id === r.id),
      )
    : []
  const updated = withSimjebBlock(
    current,
    simjebMarkdown([...runs, ...referenceOnly], new Date().toISOString()),
  )
  writeFileSync(
    reportPath,
    await format(updated, { ...(await resolveConfig(reportPath)), filepath: reportPath }),
  )
  suiteLock.success()
}

await Promise.all(Array.from({ length: concurrency }, worker))
log(
  `Wrote ${join(runsDir, "simjeb", `report-${part}.json`)}${values.publish ? " and the SimJEB section of REPORT.md" : ""}`,
)
