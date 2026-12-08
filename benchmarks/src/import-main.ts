import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { formatNumber, repairSentence } from "@loadpath/contracts"
import {
  type MesherError,
  autoMesh,
  importGeometry,
  mesh,
  surfaceFixSentence,
} from "@loadpath/mesher-gmsh"
import { ToolsLive, exitOnSignals } from "@loadpath/tools"
import { type Cause, Duration, Effect, Result } from "effect"
import { type FileRun, corpora, fileKey, markdown, summarise } from "./import-bench.ts"
import { acquireRunLock } from "./lock.ts"

/*
 * `bun run bench:import`: import and auto-mesh every file of the local dirty-STEP corpora, one at a
 * time (the machine may be busy), and report the success rate and time per file. Writes
 * benchmarks/runs/import/report.json and report.md.
 *
 *   --corpus NAME     only this corpus (abc, nist, simjeb); repeatable
 *   --match TEXT      only files whose path contains TEXT
 *   --mesh-limit S    stop a mesh after S seconds (default 300; the product allows 900)
 *   --no-mesh         import only
 */

const ROOT = resolve(import.meta.dirname, "..", "..")
const { values } = parseArgs({
  options: {
    corpus: { type: "string", multiple: true },
    match: { type: "string" },
    "mesh-limit": { type: "string", default: "300" },
    "no-mesh": { type: "boolean", default: false },
  },
})
const meshLimit = Number(values["mesh-limit"])
if (!(meshLimit > 0)) {
  console.error("--mesh-limit must be a number of seconds")
  process.exit(2)
}

const outDir = join(ROOT, "benchmarks", "runs", "import")
const lock = acquireRunLock(outDir)
if (Result.isFailure(lock)) {
  console.error(lock.failure)
  process.exit(2)
}
process.on("exit", lock.success)
exitOnSignals()

type Failure = { readonly code: string; readonly message: string }

const failureOf = (error: MesherError | Cause.TimeoutError): Failure =>
  error._tag === "MesherError"
    ? { code: error.code, message: error.message }
    : { code: "BenchTimeout", message: "stopped by the benchmark's time limit" }

const timed = async <A>(
  effect: Effect.Effect<A, MesherError | Cause.TimeoutError>,
): Promise<{ seconds: number; result: Result.Result<A, Failure> }> => {
  const started = performance.now()
  const result = await Effect.runPromise(Effect.result(Effect.mapError(effect, failureOf)))
  return { seconds: (performance.now() - started) / 1000, result }
}

const runFile = async (corpus: string, path: string, scratch: string): Promise<FileRun> => {
  rmSync(scratch, { recursive: true, force: true })
  mkdirSync(scratch, { recursive: true })
  const imported = await timed(
    // The product's own import time limit applies (it grows with the file's size).
    importGeometry(path, join(scratch, "import")).pipe(Effect.provide(ToolsLive)),
  )
  const file = fileKey(ROOT, path)
  if (Result.isFailure(imported.result)) {
    return {
      file,
      corpus,
      import: { ok: false, seconds: imported.seconds, ...imported.result.failure },
      mesh: null,
    }
  }
  const { index } = imported.result.success
  const importRow = {
    ok: true as const,
    seconds: imported.seconds,
    faces: index.faces.length,
    repairs: index.report.repairs.map(repairSentence),
    issues: index.report.counts,
  }
  if (values["no-mesh"]) return { file, corpus, import: importRow, mesh: null }
  const plan = autoMesh(index, "auto")
  const meshed = await timed(
    mesh({
      stepPath: path,
      workDir: join(scratch, "mesh"),
      globalSize: plan.globalSize,
      refinements: plan.refinements,
      order: 2,
    }).pipe(Effect.timeout(Duration.seconds(meshLimit)), Effect.provide(ToolsLive)),
  )
  return {
    file,
    corpus,
    import: importRow,
    mesh: Result.isFailure(meshed.result)
      ? { ok: false, seconds: meshed.seconds, ...meshed.result.failure }
      : {
          ok: true,
          seconds: meshed.seconds,
          elements: meshed.result.success.quality.elements,
          minSICN: meshed.result.success.quality.minSICN,
          surfaceFixes: meshed.result.success.quality.surfaceFixes.map(surfaceFixSentence),
        },
  }
}

const chosen = corpora(ROOT).filter(
  (c) => values.corpus === undefined || values.corpus.includes(c.name),
)
const runs: FileRun[] = []
for (const { name, files } of chosen) {
  for (const path of files) {
    if (values.match !== undefined && !path.includes(values.match)) continue
    const run = await runFile(name, path, join(outDir, "scratch"))
    runs.push(run)
    const meshNote =
      run.mesh === null
        ? ""
        : `, mesh ${run.mesh.ok ? "ok" : run.mesh.code} in ${formatNumber(run.mesh.seconds, 3)} s`
    process.stdout.write(
      `${run.file}: import ${run.import.ok ? "ok" : run.import.code} in ${formatNumber(run.import.seconds, 3)} s${meshNote}\n`,
    )
    // Written after every file, so a long run can be read (or stopped) part way.
    writeFileSync(join(outDir, "report.json"), `${JSON.stringify({ runs }, null, 2)}\n`)
    writeFileSync(join(outDir, "report.md"), markdown(runs))
  }
}
rmSync(join(outDir, "scratch"), { recursive: true, force: true })
for (const s of summarise(runs)) {
  process.stdout.write(
    `${s.corpus}: imported ${s.import.passed}/${s.import.total}, meshed ${s.mesh.passed}/${s.mesh.total}\n`,
  )
}
