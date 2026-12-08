import { writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"
import {
  BUILDS,
  type Build,
  type Judged,
  type SpikeOutcome,
  ccxPath,
  loadExpected,
  runSpike,
} from "./spike-runner.ts"
import { type Measured, SPIKE_NAMES } from "./spikes.ts"

/*
 * `bun run --cwd benchmarks spikes:assemblies`: runs the CalculiX 2.24 assembly spikes
 * (docs/specs/assemblies/00-foundation.md section 6) with both bundled ccx builds, compares every
 * measured number with its expected.json and prints one table. Exits 1 when a spike's verdict
 * differs from the verdict recorded in its expected.json, so a ccx change that flips a spike is
 * caught. The decks are written by make_decks.py and committed.
 *
 *   --build pastix|spooles|both   which ccx (default both)
 *   --spike NAME                  only these spikes (repeatable)
 *   --record                      write each spike's result.json (the numbers its README quotes)
 *
 * Work folders: benchmarks/runs/spikes-assemblies/<build>/<spike>/ (git-ignored).
 */

const HERE = import.meta.dirname
const RUNS = resolve(HERE, "..", "..", "runs", "spikes-assemblies")

const say = (line: string) => process.stdout.write(`${line}\n`)

const show = (value: Measured): string =>
  typeof value === "boolean"
    ? String(value)
    : Number.isNaN(value)
      ? "nothing to read"
      : Math.abs(value) >= 1e5 || (Math.abs(value) < 1e-3 && value !== 0)
        ? value.toExponential(4)
        : Number(value.toPrecision(6)).toString()

const deviation = (j: Judged): string => {
  if (typeof j.measured !== "number" || typeof j.check.expected !== "number") return ""
  if (Number.isNaN(j.measured)) return ""
  if (j.check.expected === 0) return `${show(j.measured - j.check.expected)} abs`
  return `${(((j.measured - j.check.expected) / Math.abs(j.check.expected)) * 100).toFixed(2)}%`
}

const main = async () => {
  const { values: args } = parseArgs({
    options: {
      build: { type: "string", default: "both" },
      spike: { type: "string", multiple: true },
      record: { type: "boolean", default: false },
    },
  })
  const builds: readonly Build[] =
    args.build === "both" ? BUILDS : BUILDS.filter((b) => b === args.build)
  if (builds.length === 0) throw new Error(`--build is pastix, spooles or both, not ${args.build}`)
  const chosen = (args.spike ?? [...SPIKE_NAMES]).map((name) => {
    const found = SPIKE_NAMES.find((s) => s === name)
    if (found === undefined) throw new Error(`no spike ${name}; spikes: ${SPIKE_NAMES.join(", ")}`)
    return found
  })

  const outcomes: SpikeOutcome[] = []
  for (const build of builds) {
    const ccx = ccxPath(build)
    if (ccx === null) {
      say(`${build}: ccx not found, skipped`)
      continue
    }
    for (const spike of chosen) {
      const outcome = await runSpike(spike, loadExpected(spike), build, ccx, RUNS)
      outcomes.push(outcome)
      const total = Object.values(outcome.seconds).reduce((a, b) => a + b, 0)
      say(
        `\n${spike} (${build}, ${total.toFixed(2)} s): question ${outcome.verdict.question ?? "–"}, stand-in ${outcome.verdict.standIn ?? "–"}${outcome.matchesRecord ? "" : "  << differs from expected.json's verdict"}`,
      )
      for (const j of outcome.judged) {
        const expectedText = show(j.check.expected)
        say(
          `  ${j.pass ? "ok  " : "FAIL"} ${j.check.role.padEnd(9)} ${j.check.id.padEnd(30)} expected ${expectedText.padEnd(12)} measured ${show(j.measured).padEnd(14)} ${deviation(j)}`,
        )
      }
      for (const note of outcome.notes) say(`       ${note}`)
    }
  }

  if (args.record) {
    for (const spike of chosen) {
      const mine = outcomes.filter((o) => o.spike === spike)
      const record = Object.fromEntries(
        mine.map((o) => [
          o.build,
          {
            verdict: o.verdict,
            seconds: o.seconds,
            measured: Object.fromEntries(o.judged.map((j) => [j.check.id, j.measured])),
            notes: o.notes,
          },
        ]),
      )
      writeFileSync(join(HERE, spike, "result.json"), `${JSON.stringify(record, null, 2)}\n`)
    }
  }

  const changed = outcomes.filter((o) => !o.matchesRecord)
  if (changed.length > 0) {
    say(
      `\n${changed.length} spike run(s) differ from their recorded verdict: ${changed.map((o) => `${o.spike} (${o.build})`).join(", ")}`,
    )
    process.exitCode = 1
  }
}

await main()
