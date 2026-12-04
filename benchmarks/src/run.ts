import { existsSync, readdirSync } from "node:fs"
import { mkdir, rm } from "node:fs/promises"
import { join } from "node:path"
import type { StaticSummary } from "@loadpath/contracts"
import { type PointProbe, type Session, createSession, resolveTools } from "@loadpath/server"
import { staticSummaryOf } from "./study-answer.ts"
import type { Check, Field, QuantityKind, SupportedCase, Vec3 } from "./cases.ts"

/*
 * Runs one case at one mesh size through the product: a fresh session, the case's command script,
 * mesh.set, study.run, then results.summary and results.probe. Nothing here touches the mesher or
 * solver adapters directly, so the benchmark checks what a user (or agent) gets.
 */

/** The native tools, resolved once for every case this process runs. */
const TOOLS = resolveTools()

export const BENCH_AUTHOR = { kind: "agent", name: "loadpath-bench" } as const

export interface CheckResult {
  readonly id: string
  readonly quantity: string
  readonly kind: QuantityKind
  readonly reference: number
  readonly computed: number | null
  /** Signed relative error (computed − reference) / |reference|. */
  readonly error: number | null
  readonly tolerance: number
  readonly pass: boolean
  readonly note: string | null
}

export type CheckStatus = "pass" | "warn" | "fail" | "missing"

export interface MeshRun {
  readonly meshSize: string
  /** Null when the run produced a summary; otherwise the command that failed and why. */
  readonly failure: { readonly code: string; readonly message: string } | null
  readonly status: StaticSummary["status"] | null
  readonly headline: string | null
  readonly equilibrium: { readonly status: CheckStatus; readonly value: number | null }
  readonly mesh: { readonly nodes: number; readonly elements: number; readonly size: number } | null
  readonly checks: readonly CheckResult[]
  readonly seconds: number
}

export interface RunContext {
  readonly session: Session
  readonly scratchDir: string
  readonly summary: StaticSummary | null
}

const dot = (a: Vec3, b: readonly number[]): number =>
  a[0] * (b[0] ?? 0) + a[1] * (b[1] ?? 0) + a[2] * (b[2] ?? 0)

const unit = (v: Vec3): Vec3 => {
  const n = Math.hypot(...v)
  return [v[0] / n, v[1] / n, v[2] / n]
}

export const readField = (probe: PointProbe, field: Field): number => {
  if (typeof field !== "string") return dot(unit(field.displacement), probe.displacement)
  switch (field) {
    case "principalMax":
      return Math.max(...probe.principal)
    case "principalMin":
      return Math.min(...probe.principal)
    case "vonMises":
      return probe.vonMises
  }
}

export const relativeError = (computed: number, reference: number): number =>
  (computed - reference) / Math.abs(reference)

const evaluateCheck = async (session: Session, check: Check): Promise<CheckResult> => {
  const base = {
    id: check.id,
    quantity: check.quantity,
    kind: check.kind,
    reference: check.reference.value,
    tolerance: check.tolerance,
  }
  const result = await session.execute({ cmd: "results.probe", at: check.at }, BENCH_AUTHOR)
  if (!result.ok) {
    return {
      ...base,
      computed: null,
      error: null,
      pass: false,
      note: `${result.error.code}: ${result.error.message}`,
    }
  }
  const probe = result.value as PointProbe
  const computed = readField(probe, check.field)
  const error = relativeError(computed, check.reference.value)
  const notes = [
    probe.method === "nearest-node"
      ? `probe point outside the mesh, nearest node ${probe.distance?.toFixed(3)} mm away`
      : null,
    probe.trusted ? null : "probe point is inside an excluded singular region",
  ].filter((n) => n !== null)
  return {
    ...base,
    computed,
    error,
    pass: probe.trusted && Math.abs(error) <= check.tolerance,
    note: notes.length === 0 ? null : notes.join("; "),
  }
}

export const meshSlug = (size: string): string => size.replace(/\s*mm$/, "mm").replace(".", "p")

/**
 * Run `bench` at `meshSize`. The session's scratch files (meshes, the CalculiX deck) go to
 * `scratchDir`, which is emptied first. `after` runs while the session is still open, so callers
 * can ask further questions of the same results (the tier 3 cross-check does).
 */
export const runCase = async <A = undefined>(
  bench: SupportedCase,
  meshSize: string,
  scratchDir: string,
  after?: (context: RunContext) => Promise<A>,
): Promise<{ run: MeshRun; extra: A | undefined }> => {
  const started = performance.now()
  await rm(scratchDir, { recursive: true, force: true })
  await mkdir(scratchDir, { recursive: true })
  const session = createSession({ workDir: bench.dir, scratchDir, tools: TOOLS })
  const seconds = () => (performance.now() - started) / 1000
  const failed = (code: string, message: string): { run: MeshRun; extra: undefined } => ({
    run: {
      meshSize,
      failure: { code, message },
      status: null,
      headline: null,
      equilibrium: { status: "missing", value: null },
      mesh: null,
      checks: [],
      seconds: seconds(),
    },
    extra: undefined,
  })

  const steps = [
    ...bench.script.map((s) => ({ json: s.json, cmd: s.command.cmd })),
    { json: { cmd: "mesh.set", size: meshSize }, cmd: "mesh.set" },
  ]
  for (const step of steps) {
    const result = await session.execute(step.json, BENCH_AUTHOR)
    if (!result.ok) {
      return failed(result.error.code, `${step.cmd}: ${result.error.message} ${result.error.fix}`)
    }
  }
  const ran = await session.execute({ cmd: "study.run" }, BENCH_AUTHOR)
  if (!ran.ok) return failed(ran.error.code, `study.run: ${ran.error.message} ${ran.error.fix}`)
  const answered = staticSummaryOf(ran.value)
  if (!answered.ok) return failed("UnexpectedAnswer", answered.failure)
  const { summary } = answered
  const equilibrium = summary.quality.checks.find((c) => c.id === "equilibrium")
  const checks: CheckResult[] = []
  for (const check of bench.checks) checks.push(await evaluateCheck(session, check))
  const extra = after === undefined ? undefined : await after({ session, scratchDir, summary })
  return {
    run: {
      meshSize,
      failure: null,
      status: summary.status,
      headline: summary.verdict.headline,
      equilibrium: {
        status: equilibrium?.status ?? "missing",
        value: equilibrium?.value ?? null,
      },
      mesh: summary.mesh,
      checks,
      seconds: seconds(),
    },
    extra,
  }
}

/** The CalculiX deck of the run's final solve (the singularity re-solve when there was one). */
export const finalDeck = (scratchDir: string): string | null => {
  const runs = readdirSync(scratchDir)
    .filter((d) => /^run-\d+$/.test(d))
    .toSorted((a, b) => Number(b.slice(4)) - Number(a.slice(4)))
  const latest = runs[0]
  if (latest === undefined) return null
  for (const pass of ["pass2", "pass1"]) {
    const deck = join(scratchDir, latest, pass, "job.inp")
    if (existsSync(deck)) return deck
  }
  return null
}
