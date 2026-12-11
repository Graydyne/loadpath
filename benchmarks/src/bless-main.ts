import { availableParallelism } from "node:os"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { exitOnSignals } from "@loadpath/tools"
import { Result } from "effect"
import { ensureCalculixTests } from "./calculix-tests.ts"
import { loadCases } from "./cases.ts"
import { writeFormatted } from "./formatted.ts"
import {
  type Blessed,
  FROZEN_FILE,
  type FrozenTools,
  bless,
  loadFrozen,
  thisPlatform,
} from "./frozen.ts"
import { acquireRunLock } from "./lock.ts"
import { loadSamplePins, runSample, sampleValues } from "./samples.ts"
import { frozenQuantities } from "./run.ts"
import { runSuite } from "./suite.ts"

/*
 * `bun run bench:bless <case or sample>... --reason "..."` (or `--all`): solve the named cases on
 * their finest mesh and the named samples on the default mesh, and freeze what they read now as
 * this platform's values in benchmarks/frozen.json, with the reason in the file's history.
 *
 * It refuses when a case fails its reference tolerance or a sample its pin: a value outside its
 * reference is a bug to fix, not a number to freeze. Nothing else writes frozen.json.
 */

const ROOT = resolve(import.meta.dirname, "..")
const log = (line: string) => process.stderr.write(`${line}\n`)

function fail(message: string, code = 2): never {
  console.error(message)
  process.exit(code)
}

const ok = <A>(result: Result.Result<A, string>, what: string): A =>
  Result.isSuccess(result) ? result.success : fail(`${what}: ${result.failure}`)

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    reason: { type: "string" },
    all: { type: "boolean", default: false },
    concurrency: { type: "string" },
  },
})

const reason =
  values.reason ??
  fail('Say why the values change with --reason "…": it goes into the history of frozen.json.')
if (positionals.length === 0 && values.all !== true)
  fail("Name the cases or samples to bless, or give --all.")

const runsDir = join(ROOT, "runs")
process.on("exit", ok(acquireRunLock(runsDir), "Cannot bless"))
exitOnSignals()

const frozen = ok(loadFrozen(), "Invalid frozen values")
const pins = ok(loadSamplePins(), "Invalid sample pins")
const ensured = await ensureCalculixTests(join(runsDir, "calculix-tests"))
const loaded = ok(
  loadCases({ calculixTests: Result.isSuccess(ensured) ? ensured.success : null }),
  "Invalid benchmark case",
)

// A known failure misses its reference by design, so it has no value to freeze.
const supported = loaded.filter((c) => c.status === "supported" && c.knownFailure === null)
const sampleNames: readonly string[] = pins.samples.map((p) => p.sample)
const wanted = values.all === true ? [...supported.map((c) => c.id), ...sampleNames] : positionals
const unknown = wanted.filter(
  (id) => !supported.some((c) => c.id === id) && !sampleNames.includes(id),
)
if (unknown.length > 0) {
  const notRunnable = loaded.filter((c) => unknown.includes(c.id))
  fail(
    notRunnable.length > 0
      ? `Only cases that run and pass can be frozen: ${notRunnable.map((c) => `${c.id} is ${c.status === "supported" ? "a known failure" : c.status}`).join(", ")}.`
      : `Unknown case or sample: ${unknown.join(", ")}.`,
  )
}

const cases = supported.filter((c) => wanted.includes(c.id))
const pinsWanted = pins.samples.filter((p) => wanted.includes(p.sample))
const concurrency = Math.max(
  1,
  values.concurrency === undefined
    ? Math.floor(availableParallelism() / 4)
    : Number.parseInt(values.concurrency, 10) || 1,
)
log(`Solving ${cases.length} cases and ${pinsWanted.length} samples to freeze them…`)
const suite = await runSuite(cases, {
  mode: "reference",
  concurrency,
  crossChecks: false,
  runsDir,
  calculixTests: null,
  frozen: null,
  onProgress: log,
})

const blessed: Blessed[] = []
const refused: string[] = []
const tools: FrozenTools[] = []
const numbers = (rows: readonly { readonly check: string; readonly value: number | null }[]) =>
  Object.fromEntries(rows.flatMap((r) => (r.value === null ? [] : [[r.check, r.value]])))
for (const c of suite.cases) {
  if (c.status !== "supported") continue
  const final = c.runs.at(-1)
  if (!c.pass || final === undefined) {
    refused.push(`${c.id}: ${c.reasons.join("; ")}`)
    continue
  }
  if (final.tools !== null) tools.push(final.tools)
  blessed.push({
    group: "cases",
    id: c.id,
    values: numbers(frozenQuantities(final.checks)),
  })
}
for (const pin of pinsWanted) {
  const r = await runSample(pin, pins.tolerance.relative, null)
  if (!r.pass || r.got === null) {
    refused.push(`sample ${pin.sample}: ${r.reasons.join("; ")}`)
    continue
  }
  if (r.tools !== null) tools.push(r.tools)
  blessed.push({ group: "samples", id: pin.sample, values: numbers(sampleValues(r.got)) })
}
if (refused.length > 0)
  fail(
    `Nothing was frozen: these fail their references, so their numbers are not ones to keep.\n  ${refused.join("\n  ")}`,
    1,
  )

const first = tools[0] ?? fail("No run reported its tools; nothing was frozen.", 1)
if (
  tools.some(
    (t) =>
      t.ccx !== first.ccx ||
      t.gmsh !== first.gmsh ||
      t.occ !== first.occ ||
      t.linearSolver !== first.linearSolver,
  )
)
  fail("The runs used different tools, so they cannot be frozen as one set; nothing was frozen.", 1)

const next = ok(
  bless(frozen, {
    platform: thisPlatform(),
    at: new Date().toISOString().slice(0, 10),
    reason,
    tools: first,
    blessed,
  }),
  "Not frozen",
)
await writeFormatted(FROZEN_FILE, `${JSON.stringify(next, null, 2)}\n`)
const entry = next.history.at(-1)
for (const c of entry?.changes ?? []) {
  const moved =
    c.from === null ? "" : ` (${((100 * (c.to - c.from)) / Math.abs(c.from)).toFixed(4)} %)`
  log(`  ${c.id} ${c.check}: ${c.from ?? "not frozen"} → ${c.to}${moved}`)
}
log(
  `Froze ${blessed.length} cases and samples on ${thisPlatform()}; ${entry?.changes.length ?? 0} values changed. Commit ${FROZEN_FILE} with the change that moved them.`,
)
process.exit(0)
