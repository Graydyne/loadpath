import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { availableParallelism, totalmem } from "node:os"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { currentOs, exitOnSignals } from "@loadpath/tools"
import { Result } from "effect"
import { format, resolveConfig } from "prettier"
import { ensureCalculixTests } from "./calculix-tests.ts"
import { loadCases } from "./cases.ts"
import { acquireRunLock } from "./lock.ts"
import { type SampleResult, loadSamplePins, runSample, sampleLine } from "./samples.ts"
import {
  TIMINGS,
  keepingBlocks,
  reportJson,
  reportMarkdown,
  updateReadme,
  withMarkedBlock,
} from "./report.ts"
import {
  type CalculixTests,
  type MeshMode,
  deckCount,
  headline,
  runSuite,
  suiteFailed,
} from "./suite.ts"
import { CCX_BUILDS, type CcxBuild, type TimingsReport, timingsMarkdown } from "./timings.ts"
import { PART, TIMING_SIZES, runTimings } from "./timings-run.ts"

/*
 * `bun run bench`: run the verification suite, write benchmarks/report.json and REPORT.md, and
 * refresh the verification section of the root README (between its marker comments).
 *
 *   --convergence     solve every case at each of its mesh sizes and report the change
 *   --quick           coarsest mesh only (a fast smoke run; does not overwrite the report)
 *   --only a,b        only these case ids (does not overwrite the report; skips the samples)
 *   --concurrency N   cases in flight at once (default: cores / 4, at least 1)
 *   --no-cross-check  skip tier 3: the CalculiX cross-checks, the CalculiX test-suite decks and the
 *                     cases whose references come from them
 *   --timings         instead of the suite, time one study stage by stage at about 50k, 200k and
 *                     500k elements with each ccx build (SPOOLES, PaStiX); writes timings.json and
 *                     the timings section of REPORT.md. `--builds pastix` and `--targets 50000`
 *                     narrow it (and then write only to benchmarks/runs/).
 *
 * Only one run at a time may use benchmarks/runs/ (a lock file enforces it).
 * Tier 3 downloads CalculiX's test suite once (pinned by checksum) into benchmarks/runs/.
 *
 * Every run but --only also solves the shipped samples and holds their verdicts to
 * benchmarks/sample-verdicts.json (samples.ts).
 *
 * Exits 1 when a supported tier 1 or 3 case, a cross-check, a CalculiX deck or a sample's verdict
 * fails, 2 when a case or the sample pins file is invalid.
 */

const ROOT = resolve(import.meta.dirname, "..")

const { values } = parseArgs({
  options: {
    convergence: { type: "boolean", default: false },
    quick: { type: "boolean", default: false },
    only: { type: "string" },
    concurrency: { type: "string" },
    "no-cross-check": { type: "boolean", default: false },
    timings: { type: "boolean", default: false },
    builds: { type: "string" },
    targets: { type: "string" },
  },
})

const runsDir = join(ROOT, "runs")
const log = (line: string) => process.stderr.write(`${line}\n`)

// A timings run holds its own folder for its hours of measuring, and the suite's lock only while
// it rewrites REPORT.md (as bench:simjeb does), so neither blocks the other's publishing for long.
const lock = acquireRunLock(values.timings ? join(runsDir, "timings") : runsDir)
if (Result.isFailure(lock)) {
  console.error(lock.failure)
  process.exit(2)
}
process.on("exit", lock.success)
// Ctrl-C, SIGTERM, SIGHUP: kill the solver and mesher of every case in flight, then exit.
exitOnSignals()

/** Write through the repo's Prettier config, so generated files pass `bun run fmt:check`. */
const writeFormatted = async (path: string, text: string) =>
  writeFileSync(path, await format(text, { ...(await resolveConfig(path)), filepath: path }))

const platform = () => `${currentOs().name}-${process.arch}`

if (values.timings) {
  const builds = (values.builds?.split(",") ?? [...CCX_BUILDS]).map((b) => b.trim())
  const targets = values.targets?.split(",").map(Number) ?? TIMING_SIZES.map((t) => t.target)
  const badBuild = builds.find((b) => !(CCX_BUILDS as readonly string[]).includes(b))
  const badTarget = targets.find((t) => !TIMING_SIZES.some((size) => size.target === t))
  if (badBuild !== undefined || badTarget !== undefined) {
    console.error(
      `--builds takes ${CCX_BUILDS.join(", ")}; --targets takes ${TIMING_SIZES.map((t) => t.target).join(", ")}`,
    )
    process.exit(2)
  }
  log(`Timing ${PART} with ${builds.join(", ")} at ≈ ${targets.join(", ")} elements…`)
  const runs = await runTimings(runsDir, log, { builds: builds as CcxBuild[], targets })
  const report: TimingsReport = {
    generatedAt: new Date().toISOString(),
    platform: platform(),
    cores: availableParallelism(),
    memoryGb: Math.round(totalmem() / 2 ** 30),
    part: `examples/${PART}`,
    runs,
  }
  const published = values.builds === undefined && values.targets === undefined
  const outDir = published ? ROOT : runsDir
  await writeFormatted(join(outDir, "timings.json"), `${JSON.stringify(report, null, 2)}\n`)
  let reportLock = acquireRunLock(runsDir)
  for (let waited = 0; Result.isFailure(reportLock) && waited < 3600; waited += 5) {
    await new Promise((r) => setTimeout(r, 5000))
    reportLock = acquireRunLock(runsDir)
  }
  if (Result.isFailure(reportLock)) log(`${reportLock.failure}; REPORT.md not updated`)
  else {
    const reportPath = join(outDir, "REPORT.md")
    const current = existsSync(reportPath) ? readFileSync(reportPath, "utf8") : ""
    await writeFormatted(reportPath, withMarkedBlock(current, TIMINGS, timingsMarkdown(report)))
    reportLock.success()
  }
  process.stdout.write(`${timingsMarkdown(report)}\n`)
  process.exit(runs.every((r) => r.outcome.ok) ? 0 : 1)
}

let calculixTests: CalculixTests | null = null
if (!values["no-cross-check"]) {
  const ensured = await ensureCalculixTests(join(runsDir, "calculix-tests"))
  calculixTests = Result.isSuccess(ensured)
    ? { testDir: ensured.success }
    : { unavailable: ensured.failure }
  if (Result.isFailure(ensured)) log(`CalculiX test suite not loaded: ${ensured.failure}`)
}

const loaded = loadCases({
  calculixTests:
    calculixTests !== null && "testDir" in calculixTests ? calculixTests.testDir : null,
})
if (Result.isFailure(loaded)) {
  console.error(`Invalid benchmark case: ${loaded.failure}`)
  process.exit(2)
}
const pins = loadSamplePins()
if (Result.isFailure(pins)) {
  console.error(`Invalid sample pins: ${pins.failure}`)
  process.exit(2)
}
const only = values.only?.split(",").map((s) => s.trim())
const unknown = only?.filter((id) => !loaded.success.some((c) => c.id === id)) ?? []
if (unknown.length > 0) {
  console.error(`Unknown case id(s): ${unknown.join(", ")}`)
  process.exit(2)
}
const cases =
  only === undefined ? loaded.success : loaded.success.filter((c) => only.includes(c.id))
const mode: MeshMode = values.quick ? "quick" : values.convergence ? "convergence" : "reference"
const concurrency = Math.max(
  1,
  values.concurrency === undefined
    ? Math.floor(availableParallelism() / 4)
    : Number.parseInt(values.concurrency, 10) || 1,
)
log(`Running ${cases.length} cases (${mode} mesh, ${concurrency} at a time)…`)
const result = await runSuite(cases, {
  mode,
  concurrency,
  crossChecks: !values["no-cross-check"],
  runsDir,
  calculixTests: only === undefined ? calculixTests : null,
  onProgress: log,
})

const samples: SampleResult[] = []
if (only === undefined) {
  log(`Solving ${pins.success.samples.length} samples against their pinned verdicts…`)
  for (const pin of pins.success.samples)
    samples.push(await runSample(pin, pins.success.tolerance.relative))
}

const env = {
  generatedAt: new Date().toISOString(),
  node: process.versions.node,
  platform: platform(),
}
// Only a full run replaces the published report; partial runs write next to their scratch files.
const published = only === undefined && mode !== "quick"
const outDir = published ? ROOT : runsDir
mkdirSync(outDir, { recursive: true })
await writeFormatted(join(outDir, "report.json"), reportJson(result, env))
// The SimJEB and timings sections come from other commands; keep them when the suite rewrites.
const reportPath = join(outDir, "REPORT.md")
const previous = existsSync(reportPath) ? readFileSync(reportPath, "utf8") : ""
await writeFormatted(reportPath, keepingBlocks(reportMarkdown(result, env), previous))
if (published) {
  const readmePath = join(ROOT, "..", "README.md")
  const updated = existsSync(readmePath)
    ? updateReadme(readFileSync(readmePath, "utf8"), result)
    : null
  if (updated === null) log("README.md has no verification markers; its section was not updated.")
  else await writeFormatted(readmePath, updated)
}

for (const c of result.cases) {
  if (c.status === "not-supported") log(`  pending  ${c.id} (needs ${c.requires})`)
  else if (c.status === "skipped") log(`  skipped  ${c.id} (${c.reason})`)
  else log(`  ${c.pass ? "pass" : "FAIL"}     ${c.id}${c.pass ? "" : `: ${c.reasons.join("; ")}`}`)
}
for (const r of samples) log(sampleLine(r))
log(`Report: ${join(outDir, "REPORT.md")} (${result.seconds.toFixed(0)} s)`)
process.stdout.write(
  `${headline(result)}; ${result.crossChecks.passed} of ${result.crossChecks.total} cross-checks pass; ` +
    `${deckCount(result).passed} of ${deckCount(result).total} CalculiX test decks match their references` +
    (samples.length === 0
      ? "\n"
      : `; ${samples.filter((r) => r.pass).length} of ${samples.length} sample verdicts match their pins\n`),
)
process.exit(suiteFailed(result) || samples.some((r) => !r.pass) ? 1 : 0)
