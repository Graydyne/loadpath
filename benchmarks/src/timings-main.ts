import { execFileSync } from "node:child_process"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { exitOnSignals } from "@loadpath/tools"
import { Result } from "effect"
import { format, resolveConfig } from "prettier"
import { acquireRunLock } from "./lock.ts"
import { TIMINGS, withMarkedBlock } from "./report.ts"
import { judge } from "./timings-gate.ts"
import { PART, TIMING_SIZES, runTimings, thisMachine } from "./timings-run.ts"
import {
  CCX_BUILDS,
  type CcxBuild,
  type TimingsRecord,
  decodeTimingsRecord,
  timingsMarkdown,
} from "./timings.ts"

/*
 * `bun run bench:timings`: time the L-bracket study stage by stage, three times per ccx build at
 * about 200k elements, and write benchmarks/runs/timings.json (machine, builds, solvers, commit).
 * Refuses on a busy or swapping machine (timings-gate.ts QUIET).
 *
 *   --gate          judge the record: the 60 s budget per stage and no regression against
 *                   benchmarks/timings-accepted.json (exit 1 on a failure, 3 when refused)
 *   --accept        after a passing gate, make this record the accepted one
 *   --force         measure on a busy machine anyway; the record is marked noisy and never judged
 *   --runs N        measurements per build and size (default 3)
 *   --builds a,b    pastix, spooles (default both)
 *   --targets a,b   50000, 200000, 500000 (default 200000)
 *   --keep-decks D  keep each build's first decks (pass1, pass2) in D, for timing ccx alone
 *   --publish       write the timings section of REPORT.md
 */

const ROOT = resolve(import.meta.dirname, "..")
const ACCEPTED = join(ROOT, "timings-accepted.json")

const { values } = parseArgs({
  options: {
    gate: { type: "boolean", default: false },
    accept: { type: "boolean", default: false },
    force: { type: "boolean", default: false },
    runs: { type: "string", default: "3" },
    builds: { type: "string", default: CCX_BUILDS.join(",") },
    targets: { type: "string", default: "200000" },
    "keep-decks": { type: "string" },
    publish: { type: "boolean", default: false },
  },
})

const builds = values.builds.split(",").map((b) => b.trim())
const targets = values.targets.split(",").map(Number)
const runs = Number(values.runs)
const badBuild = builds.find((b) => !(CCX_BUILDS as readonly string[]).includes(b))
const badTarget = targets.find((t) => !TIMING_SIZES.some((size) => size.target === t))
if (badBuild !== undefined || badTarget !== undefined || !(Number.isInteger(runs) && runs >= 1)) {
  console.error(
    `--builds takes ${CCX_BUILDS.join(", ")}; --targets takes ${TIMING_SIZES.map((t) => t.target).join(", ")}; --runs a whole number ≥ 1`,
  )
  process.exit(2)
}

const runsDir = join(ROOT, "runs")
const log = (line: string) => process.stderr.write(`${line}\n`)
const lock = acquireRunLock(join(runsDir, "timings"))
if (Result.isFailure(lock)) {
  console.error(lock.failure)
  process.exit(2)
}
process.on("exit", lock.success)
exitOnSignals()

const writeFormatted = async (path: string, text: string) =>
  writeFileSync(path, await format(text, { ...(await resolveConfig(path)), filepath: path }))

const gitHash = (): string => {
  try {
    const head = execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8" }).trim()
    const dirty = execFileSync("git", ["status", "--porcelain", "--untracked-files=no"], {
      encoding: "utf8",
    }).trim()
    return dirty === "" ? head : `${head}+dirty`
  } catch {
    return "unknown"
  }
}

log(`Timing ${PART} with ${builds.join(", ")} at ≈ ${targets.join(", ")} elements, ${runs}× each…`)
const outcome = await runTimings(runsDir, log, {
  builds: builds as CcxBuild[],
  targets,
  runs,
  force: values.force,
  keepDecksIn: values["keep-decks"] ?? null,
})
if ("refused" in outcome) {
  console.error(
    `Not measuring: ${outcome.refused}. A noisy number is worse than none; wait for the machine to quieten, or pass --force to record it marked noisy.`,
  )
  process.exit(3)
}

const record: TimingsRecord = {
  generatedAt: new Date().toISOString(),
  git: gitHash(),
  machine: thisMachine(),
  part: `examples/${PART}`,
  noisy: outcome.noisy,
  rows: outcome.rows,
}
await writeFormatted(join(runsDir, "timings.json"), `${JSON.stringify(record, null, 2)}\n`)
process.stdout.write(`${timingsMarkdown(record)}\n`)

if (values.publish) {
  const reportPath = join(ROOT, "REPORT.md")
  const current = existsSync(reportPath) ? readFileSync(reportPath, "utf8") : ""
  await writeFormatted(reportPath, withMarkedBlock(current, TIMINGS, timingsMarkdown(record)))
}

if (values.gate || values.accept) {
  let accepted: TimingsRecord | null = null
  if (existsSync(ACCEPTED)) {
    const decoded = decodeTimingsRecord(readFileSync(ACCEPTED, "utf8"))
    if (Result.isFailure(decoded)) {
      console.error(`${ACCEPTED} is not a timings record: ${decoded.failure.message}`)
      process.exit(2)
    }
    accepted = decoded.success
  }
  const result = judge(record, accepted)
  if (result.kind === "refused") {
    console.error(`Gate refused: ${result.reason}.`)
    process.exit(3)
  }
  for (const failure of result.failures) console.error(`  FAIL  ${failure}`)
  if (result.failures.length > 0) process.exit(1)
  console.error("Gate passed.")
  if (values.accept) {
    await writeFormatted(ACCEPTED, `${JSON.stringify(record, null, 2)}\n`)
    console.error(`Accepted: ${ACCEPTED}`)
  }
}
process.exit(outcome.rows.every((r) => r.failures.length === 0) ? 0 : 1)
