import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { availableParallelism } from "node:os"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { currentOs, exitOnSignals } from "@loadpath/tools"
import { Result } from "effect"
import { format, resolveConfig } from "prettier"
import { ensureCalculixTests } from "./calculix-tests.ts"
import { loadCases } from "./cases.ts"
import { acquireRunLock } from "./lock.ts"
import { reportJson, reportMarkdown, simjebBlock, updateReadme, withSimjebBlock } from "./report.ts"
import {
  type CalculixTests,
  type MeshMode,
  deckCount,
  headline,
  runSuite,
  suiteFailed,
} from "./suite.ts"

/*
 * `pnpm bench`: run the verification suite, write benchmarks/report.json and REPORT.md, and
 * refresh the verification section of the root README (between its marker comments).
 *
 *   --convergence     solve every case at each of its mesh sizes and report the change
 *   --quick           coarsest mesh only (a fast smoke run; does not overwrite the report)
 *   --only a,b        only these case ids (does not overwrite the report)
 *   --concurrency N   cases in flight at once (default: cores / 4, at least 1)
 *   --no-cross-check  skip tier 3: the CalculiX cross-checks, the CalculiX test-suite decks and the
 *                     cases whose references come from them
 *
 * Only one run at a time may use benchmarks/runs/ (a lock file enforces it).
 * Tier 3 downloads CalculiX's test suite once (pinned by checksum) into benchmarks/runs/.
 *
 * Exits 1 when a supported tier 1 or 3 case, a cross-check or a CalculiX deck fails, 2 when a case
 * file is invalid.
 */

const ROOT = resolve(import.meta.dirname, "..")

const { values } = parseArgs({
  options: {
    convergence: { type: "boolean", default: false },
    quick: { type: "boolean", default: false },
    only: { type: "string" },
    concurrency: { type: "string" },
    "no-cross-check": { type: "boolean", default: false },
  },
})

const runsDir = join(ROOT, "runs")
const log = (line: string) => process.stderr.write(`${line}\n`)

const lock = acquireRunLock(runsDir)
if (Result.isFailure(lock)) {
  console.error(lock.failure)
  process.exit(2)
}
process.on("exit", lock.success)
// Ctrl-C, SIGTERM, SIGHUP: kill the solver and mesher of every case in flight, then exit.
exitOnSignals()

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

const env = {
  generatedAt: new Date().toISOString(),
  node: process.versions.node,
  platform: `${currentOs().name}-${process.arch}`,
}
// Only a full run replaces the published report; partial runs write next to their scratch files.
const published = only === undefined && mode !== "quick"
const outDir = published ? ROOT : runsDir
/** Write through the repo's Prettier config, so generated files pass `pnpm fmt:check`. */
const writeFormatted = async (path: string, text: string) =>
  writeFileSync(path, await format(text, { ...(await resolveConfig(path)), filepath: path }))

mkdirSync(outDir, { recursive: true })
await writeFormatted(join(outDir, "report.json"), reportJson(result, env))
// The SimJEB section comes from `pnpm bench:simjeb`; keep it when the suite rewrites the report.
const reportPath = join(outDir, "REPORT.md")
const previous = existsSync(reportPath) ? readFileSync(reportPath, "utf8") : ""
await writeFormatted(
  reportPath,
  withSimjebBlock(reportMarkdown(result, env), simjebBlock(previous)),
)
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
log(`Report: ${join(outDir, "REPORT.md")} (${result.seconds.toFixed(0)} s)`)
process.stdout.write(
  `${headline(result)}; ${result.crossChecks.passed} of ${result.crossChecks.total} cross-checks pass; ` +
    `${deckCount(result).passed} of ${deckCount(result).total} CalculiX test decks match their references\n`,
)
process.exit(suiteFailed(result) ? 1 : 0)
