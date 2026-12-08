import { spawn } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { performance } from "node:perf_hooks"
import { resolveTools, toolsCheckout } from "@loadpath/tools"
import { Result, Schema } from "effect"
import type { DeckRun } from "./outputs.ts"
import { type Measured, SPIKES, type SpikeName } from "./spikes.ts"

/*
 * Runs one assembly spike: its decks through ccx, its measurements, and the judgement of each
 * against expected.json. The CLI (run.ts) and the guard test
 * (benchmarks/test/spikes-assemblies.test.ts) both use it.
 */

const HERE = import.meta.dirname

const Verdict = Schema.Literals(["pass", "fail"])
const Role = Schema.Literals(["question", "stand-in", "finding"])
const Common = {
  id: Schema.String,
  role: Role,
  label: Schema.String,
  source: Schema.String,
}
const CheckSchema = Schema.Union([
  Schema.Struct({ ...Common, expected: Schema.Finite, relTol: Schema.Finite }),
  Schema.Struct({ ...Common, expected: Schema.Finite, absTol: Schema.Finite }),
  Schema.Struct({ ...Common, expected: Schema.Boolean }),
])
export type Check = typeof CheckSchema.Type
const ExpectedSchema = Schema.Struct({
  question: Schema.String,
  verdict: Schema.Struct({ question: Verdict, standIn: Schema.NullOr(Verdict) }),
  checks: Schema.Array(CheckSchema),
})
export type Expected = typeof ExpectedSchema.Type
const decodeExpected = Schema.decodeUnknownResult(Schema.fromJsonString(ExpectedSchema))

/** A spike's expected.json, decoded; throws with the file and the reason when it does not decode. */
export const loadExpected = (spike: SpikeName): Expected => {
  const decoded = decodeExpected(readFileSync(join(HERE, spike, "expected.json"), "utf8"))
  if (Result.isFailure(decoded))
    throw new Error(`${spike}/expected.json: ${String(decoded.failure)}`)
  return decoded.success
}

export const BUILDS = ["pastix", "spooles"] as const
export type Build = (typeof BUILDS)[number]

/** PaStiX ccx as the product finds it; the conda-forge SPOOLES ccx from .tools/env. */
export const ccxPath = (build: Build): string | null => {
  if (build === "pastix") return resolveTools().ccx
  const root = toolsCheckout(process.env)
  const path = root === null ? null : join(root.tools, "env", "bin", "ccx")
  return path !== null && existsSync(path) ? path : null
}

const read = (path: string): string | null => (existsSync(path) ? readFileSync(path, "utf8") : null)

const runCcx = (ccx: string, dir: string, job: string, threads: number): Promise<DeckRun> =>
  new Promise((done) => {
    const started = performance.now()
    const t = String(threads)
    const child = spawn(ccx, ["-i", job], {
      cwd: dir,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        OMP_NUM_THREADS: t,
        CCX_NPROC_STIFFNESS: t,
        CCX_NPROC_EQUATION_SOLVER: t,
        CCX_NPROC_RESULTS: t,
      },
    })
    let out = ""
    let err = ""
    child.stdout.on("data", (d: Buffer) => (out += d.toString()))
    child.stderr.on("data", (d: Buffer) => (err += d.toString()))
    const finish = (exitCode: number) =>
      done({
        job,
        exitCode,
        seconds: (performance.now() - started) / 1000,
        log: out + err,
        dat: read(join(dir, `${job}.dat`)),
        frd: read(join(dir, `${job}.frd`)),
        sta: read(join(dir, `${job}.sta`)),
        tieMissNam: read(join(dir, `${job}_WarnNodeMissTiedContact.nam`)),
      })
    child.on("error", (e) => {
      err += `could not start ${ccx}: ${e.message}`
      finish(-1)
    })
    child.on("close", (code) => finish(code ?? -1))
  })

export interface Judged {
  readonly check: Check
  readonly measured: Measured
  readonly pass: boolean
}

const judge = (check: Check, measured: Measured): Judged => {
  if ("relTol" in check || "absTol" in check) {
    if (typeof measured !== "number") return { check, measured, pass: false }
    const tolerance = "relTol" in check ? check.relTol * Math.abs(check.expected) : check.absTol
    return { check, measured, pass: Math.abs(measured - check.expected) <= tolerance }
  }
  return { check, measured, pass: measured === check.expected }
}

export type VerdictValue = "pass" | "fail" | null

const verdictOf = (judged: readonly Judged[], role: Check["role"]): VerdictValue => {
  const mine = judged.filter((j) => j.check.role === role)
  return mine.length === 0 ? null : mine.every((j) => j.pass) ? "pass" : "fail"
}

export interface SpikeOutcome {
  readonly spike: SpikeName
  readonly build: Build
  readonly judged: readonly Judged[]
  readonly notes: readonly string[]
  readonly seconds: Readonly<Record<string, number>>
  readonly verdict: { readonly question: VerdictValue; readonly standIn: VerdictValue }
  readonly matchesRecord: boolean
}

const runKey = (job: string, index: number, threads: number) => `${job}@${threads}#${index}`

/** Run one spike's decks with one ccx in `workRoot/<build>/<spike>/`, measure and judge them. */
export const runSpike = async (
  spike: SpikeName,
  expected: Expected,
  build: Build,
  ccx: string,
  workRoot: string,
): Promise<SpikeOutcome> => {
  const definition = SPIKES[spike]
  const folder = join(HERE, spike)
  const runs = new Map<string, DeckRun>()
  for (const deck of definition.decks) {
    const threads = deck.threads ?? 1
    for (let index = 0; index < (deck.repeat ?? 1); index++) {
      const dir = join(workRoot, build, spike, `${deck.job}-t${threads}-${index}`)
      rmSync(dir, { recursive: true, force: true })
      mkdirSync(dir, { recursive: true })
      copyFileSync(join(folder, `${deck.job}.inp`), join(dir, `${deck.job}.inp`))
      runs.set(runKey(deck.job, index, threads), await runCcx(ccx, dir, deck.job, threads))
    }
  }
  const { values, notes } = definition.measure({
    run: (job, options = {}) => {
      const found = runs.get(runKey(job, options.index ?? 0, options.threads ?? 1))
      if (found === undefined) throw new Error(`${spike} reads ${job}, which it does not run`)
      return found
    },
    deck: (job) => readFileSync(join(folder, `${job}.inp`), "utf8"),
  })
  const ids = new Set(expected.checks.map((c) => c.id))
  const unexpected = Object.keys(values).filter((id) => !ids.has(id))
  const unmeasured = [...ids].filter((id) => !(id in values))
  if (unexpected.length > 0 || unmeasured.length > 0) {
    throw new Error(
      `${spike}: expected.json and spikes.ts disagree (no expected value: ${unexpected.join(", ") || "none"}; not measured: ${unmeasured.join(", ") || "none"})`,
    )
  }
  const judged = expected.checks.map((check) => judge(check, values[check.id] ?? Number.NaN))
  const verdict = {
    question: verdictOf(judged, "question"),
    standIn: verdictOf(judged, "stand-in"),
  }
  const seconds: Record<string, number> = {}
  for (const [k, run] of runs) seconds[k] = Number(run.seconds.toFixed(3))
  return {
    spike,
    build,
    judged,
    notes,
    seconds,
    verdict,
    matchesRecord:
      verdict.question === expected.verdict.question &&
      verdict.standIn === expected.verdict.standIn,
  } satisfies SpikeOutcome
}
