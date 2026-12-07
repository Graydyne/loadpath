import { mkdir, rm } from "node:fs/promises"
import type { StaticSummary } from "@loadpath/contracts"
import { type PointProbe, type Session, createSession, resolveTools } from "@loadpath/server"
import { BENCH_AUTHOR } from "./run.ts"
import { withMeshLimit } from "./mesh-limit.ts"
import {
  type ReferenceCase,
  type ReferenceRun,
  neighbourNodes,
  referenceRun,
  smoothNodes,
} from "./simjeb-ccx.ts"
import { NOT_RUN, stage } from "./simjeb-report.ts"
import { staticSummaryOf } from "./study-answer.ts"
import {
  type BracketFiles,
  type Coupling,
  LOAD_CASES,
  type LoadCaseKey,
  type Vec3,
} from "./simjeb-data.ts"

/*
 * One SimJEB bracket, three ways. On OptiStruct's own mesh, CalculiX with four-node tetrahedra
 * must reproduce OptiStruct (the supports and loads are read right) and with ten-node tetrahedra
 * gives the reference (simjeb-ccx.ts). Then through the product: import the STEP file, find the
 * faces OptiStruct's couplings act on, fix the four bolt holes, load the pin holes with a remote
 * force (OptiStruct's RBE3 is the same distributing coupling) for each load case, and compare with
 * the C3D10 reference. A tier 3 cross-check: another solver on another mesh, not ground truth.
 */

/** Peak displacement magnitude on OptiStruct's mesh: published, and CalculiX's two reruns. */
export interface ReferencePeaks {
  readonly optistruct: number
  /** null when that CalculiX run failed. */
  readonly c3d4: number | null
  readonly c3d10: number | null
}

/**
 * Von Mises where the C3D10 reference is highest on the surface, away from the supports and the
 * pin, at the points where our probe is trusted (outside every excluded singular region).
 */
export interface StressAgreement {
  /** Candidate points left out because the reference spikes there (see `smoothNodes`). */
  readonly rough: number
  readonly probed: number
  readonly trusted: number
  /** Median and 90th percentile of |ours − reference| / reference over the trusted points. */
  readonly median: number
  readonly p90: number
  /** The trusted point where the reference is highest. */
  readonly hotspot: {
    readonly loadpath: number
    readonly reference: number
    readonly error: number
  }
}

/**
 * Who stopped a load case: Loadpath (a command refused or failed, which the report shows), or
 * this harness (it could not read an answer, or threw), which says nothing about Loadpath and is
 * never published (simjeb-results.ts).
 */
export type StoppedBy = "loadpath" | "harness"

export type LoadpathCase =
  | {
      readonly ran: false
      readonly stoppedBy: StoppedBy
      readonly failure: string
      readonly seconds: number
    }
  | {
      readonly ran: true
      readonly displacement: number
      /** Peak von Mises over trusted nodes (excluded singular regions left out). */
      readonly vonMises: number | null
      readonly stress: StressAgreement | null
      /**
       * The product's own convergence check: how much the trusted peak stress moved when the mesh
       * around the hot spots was halved (null: nothing to compare).
       */
      readonly convergence: {
        readonly status: "pass" | "warn" | "fail"
        readonly growthPct: number | null
      }
      readonly seconds: number
    }

export interface LoadCaseResult {
  readonly key: LoadCaseKey
  readonly peaks: ReferencePeaks
  readonly loadpath: LoadpathCase
}

export interface ReferenceStatus {
  readonly failure: string | null
  readonly seconds: number
}

export interface BracketRun {
  readonly id: number
  readonly meshSize: string
  readonly reference: { readonly c3d4: ReferenceStatus; readonly c3d10: ReferenceStatus }
  /** Why the product stopped before any load case ran (import, set-up), or null. */
  readonly failure: string | null
  readonly elements: number | null
  /** geometry.import alone. */
  readonly importSeconds: number | null
  readonly cases: readonly LoadCaseResult[]
  readonly seconds: number
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const norm = (a: Vec3) => Math.hypot(a[0], a[1], a[2])
const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const scale = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s]
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]

const quantile = (values: readonly number[], q: number): number => {
  const sorted = values.toSorted((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? NaN
}

/**
 * A moment as two equal and opposite remote forces 500 mm either side of `centre` (Loadpath's
 * remote load has no moment of its own; the couple is exact).
 */
export const couple = (
  centre: Vec3,
  moment: Vec3,
): readonly { readonly point: Vec3; readonly force: Vec3 }[] => {
  const m = norm(moment)
  const n = scale(moment, 1 / m)
  const trial: Vec3 = Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]
  const u = scale(cross(n, trial), 1 / norm(cross(n, trial)))
  const v = cross(n, u)
  const d = 500
  // (−d u) × (−F v) + (d u) × (F v) = 2 d F (u × v) = 2 d F n
  const f = m / (2 * d)
  return [
    { point: add(centre, scale(u, -d)), force: scale(v, -f) },
    { point: add(centre, scale(u, d)), force: scale(v, f) },
  ]
}

const direction = (v: Vec3): Vec3 => scale(v, 1 / norm(v))

type Exec = (command: object) => Promise<unknown>

/** A Loadpath command that answered with an error: the product's outcome, not the harness's. */
export class CommandFailed extends Error {}

const stoppedBy = (error: unknown): StoppedBy =>
  error instanceof CommandFailed ? "loadpath" : "harness"
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

export interface FaceMatch {
  readonly faces: readonly string[]
  readonly distance?: number
}

/**
 * The faces a coupling acts on, from one `geometry.query` answer per sampled coupling node: a node
 * votes for the face it lies on when exactly one face is within 0.05 mm (a node on an edge touches
 * two faces, and a freeform face is only measured to its bounding box, so those do not vote). Faces
 * with at least two votes are kept.
 */
export const voteFaces = (perNode: readonly (readonly FaceMatch[])[]): string[] => {
  const votes = new Map<string, number>()
  for (const matches of perNode) {
    const touching = matches.filter((m) => (m.distance ?? Infinity) < 0.05)
    const face = touching.length === 1 ? touching[0]?.faces[0] : undefined
    if (face !== undefined) votes.set(face, (votes.get(face) ?? 0) + 1)
  }
  return [...votes].filter(([, n]) => n >= 2).map(([face]) => face)
}

/** The faces near `p` of this kind, or null when the part has no face of that kind at all. */
const queryFaces = async (exec: Exec, kind: string, p: Vec3): Promise<FaceMatch[] | null> => {
  try {
    const found = (await exec({ cmd: "geometry.query", query: { kind, near: [...p] } })) as {
      matches: FaceMatch[]
    }
    return found.matches
  } catch (error) {
    if (String(error).includes("SelectorUnresolved")) return null
    throw error
  }
}

/**
 * Bolt and pin holes are cylinders in most brackets; ask for cylinders first (exact distances) and
 * fall back to any face. No `count`: the query then never has to break a tie between equally close
 * faces (it refuses to), and every face within reach comes back with its distance.
 */
export type CouplingFaces =
  { readonly ok: true; readonly faces: string[] } | { readonly ok: false; readonly reason: string }

export const couplingFaces = async (exec: Exec, coupling: Coupling): Promise<CouplingFaces> => {
  const stride = Math.max(1, Math.floor(coupling.nodes.length / 40))
  const sampled = coupling.nodes.filter((_, i) => i % stride === 0)
  let cylinders = true
  for (const kind of ["cylinder", "face"] as const) {
    const perNode: FaceMatch[][] = []
    for (const p of sampled) {
      const found = await queryFaces(exec, kind, p)
      if (found === null) break
      perNode.push(found)
    }
    if (kind === "cylinder" && perNode.length === 0) cylinders = false
    const faces = voteFaces(perNode)
    if (faces.length > 0) return { ok: true, faces }
  }
  return {
    ok: false,
    reason: cylinders
      ? "no face lies under the coupling nodes"
      : "the part has no cylinder faces, and geometry.query measures freeform faces only to their bounding boxes, so the hole cannot be told from its neighbours",
  }
}

/** The native tools, resolved once for every bracket this process runs. */
const TOOLS = resolveTools()

export type SimjebPart = "references" | "loadpath" | "both"

export interface BracketOptions {
  readonly meshSize: string
  readonly scratchDir: string
  /** Seconds a study may mesh before the benchmark kills it (null: the product's own limit). */
  readonly meshLimitSeconds: number | null
  /** Threads for the CalculiX reference runs. */
  readonly threads: number
  /**
   * What to run: the CalculiX references (solved, or read from their cache), Loadpath (with the
   * references read from cache only), or both.
   */
  readonly part: SimjebPart
  readonly onCase: (result: LoadCaseResult) => void
}

const status = (run: ReferenceRun): ReferenceStatus => ({
  failure: run.ok ? null : run.failure,
  seconds: run.seconds,
})

const convergenceOf = (
  summary: StaticSummary,
): Extract<LoadpathCase, { ran: true }>["convergence"] => {
  const check = summary.quality.checks.find((c) => c.id === "convergence")
  return { status: check?.status ?? "pass", growthPct: check?.value ?? null }
}

/** Reference surface points worth probing: away from the bolts (15 mm) and the pin (30 mm). */
const probeCandidates = (bracket: BracketFiles): number[] => {
  const { model, field } = bracket
  const away = (p: Vec3) =>
    model.bolts.every((b) => norm(sub(p, b.centre)) > 15) && norm(sub(p, model.pin.centre)) > 30
  return field.points.flatMap((p, i) => (field.surface[i] === true && away(p) ? [i] : []))
}

export const runBracket = async (
  bracket: BracketFiles,
  { meshSize, scratchDir, meshLimitSeconds, threads, part, onCase }: BracketOptions,
  stressProbes = 60,
): Promise<BracketRun> => {
  const started = performance.now()
  const seconds = () => (performance.now() - started) / 1000
  const { model, field } = bracket

  // The references on OptiStruct's mesh do not depend on our mesher: they run for every bracket.
  const solve = { threads, compute: part !== "loadpath" }
  const c3d4 = await referenceRun(model, "C3D4", bracket.dir, solve)
  const c3d10 = await referenceRun(model, "C3D10", bracket.dir, solve)
  const reference = { c3d4: status(c3d4), c3d10: status(c3d10) }
  const peaks = (key: LoadCaseKey): ReferencePeaks => ({
    optistruct: field.displacement[key].reduce((a, b) => Math.max(a, b), 0),
    c3d4: c3d4.ok ? c3d4.cases[key].peakDisplacement : null,
    c3d10: c3d10.ok ? c3d10.cases[key].peakDisplacement : null,
  })

  let importSeconds: number | null = null
  const stopped = (failure: string, by: StoppedBy): BracketRun => {
    const cases = LOAD_CASES.map(({ key }) => ({
      key,
      peaks: peaks(key),
      loadpath: { ran: false, stoppedBy: by, failure, seconds: 0 } as const,
    }))
    for (const c of cases) onCase(c)
    return {
      id: model.id,
      meshSize,
      reference,
      failure,
      elements: null,
      importSeconds,
      cases,
      seconds: seconds(),
    }
  }
  if (part === "references") return stopped(NOT_RUN, "loadpath")
  await rm(scratchDir, { recursive: true, force: true })
  await mkdir(scratchDir, { recursive: true })
  const session: Session = createSession({ workDir: bracket.dir, scratchDir, tools: TOOLS })
  const exec: Exec = async (command) => {
    const r = await session.execute(command, BENCH_AUTHOR)
    if (!r.ok) {
      throw new CommandFailed(
        `${(command as { cmd: string }).cmd}: ${r.error.code}: ${r.error.message.split("\n")[0]}`,
      )
    }
    return r.value
  }
  const loadIds = new Map<LoadCaseKey, string[]>()
  try {
    const importStarted = performance.now()
    await exec({ cmd: "geometry.import", path: "part.step" })
    importSeconds = (performance.now() - importStarted) / 1000
    await exec({
      cmd: "material.assign",
      custom: {
        name: "Ti-6Al-4V (SimJEB)",
        E: `${model.material.E} MPa`,
        nu: model.material.nu,
        density: `${model.material.density} t/mm^3`,
      },
    })
    const found = await Promise.all([...model.bolts, model.pin].map((c) => couplingFaces(exec, c)))
    const missing = found.find((f) => !f.ok)
    if (missing !== undefined && !missing.ok) {
      return stopped(
        `could not find the coupled faces in the STEP file: ${missing.reason}`,
        "loadpath",
      )
    }
    const faces = found.map((f) => (f.ok ? f.faces : []))
    const pinFaces = faces.at(-1) ?? []
    const boltFaces = faces.slice(0, -1).flat()
    await exec({ cmd: "support.add", kind: "fixed", target: { faces: boltFaces }, name: "Bolts" })
    for (const { key } of LOAD_CASES) {
      const { force, moment } = model.loads[key]
      const pieces = [
        ...(norm(force) > 0 ? [{ point: model.pin.centre, force }] : []),
        ...(norm(moment) > 0 ? couple(model.pin.centre, moment) : []),
      ]
      const ids: string[] = []
      for (const [i, piece] of pieces.entries()) {
        const added = (await exec({
          cmd: "load.add",
          kind: "remote",
          target: { faces: pinFaces },
          value: `${norm(piece.force)} N`,
          direction: [...direction(piece.force)],
          point: [...piece.point],
          name: `${key} ${i + 1}`,
        })) as { created: readonly string[] }
        for (const x of added.created) ids.push(x)
      }
      loadIds.set(key, ids)
    }
    await exec({ cmd: "mesh.set", size: meshSize })
  } catch (error) {
    return stopped(messageOf(error), stoppedBy(error))
  }

  const candidates = probeCandidates(bracket)
  const neighbours = neighbourNodes(
    model.tets,
    new Set(candidates.map((i) => bracket.field.ids[i] ?? -1)),
  )
  const cases: LoadCaseResult[] = []
  let elements: number | null = null
  // The load cases share geometry and mesh settings, so once one fails to mesh the rest would
  // fail the same way after the same (up to 15 min) wait.
  let meshFailure: { readonly key: LoadCaseKey; readonly failure: string } | null = null
  for (const { key } of LOAD_CASES) {
    const caseStarted = performance.now()
    const done = (loadpath: LoadpathCase) => {
      const result = { key, peaks: peaks(key), loadpath }
      cases.push(result)
      onCase(result)
    }
    const failed = (failure: string, by: StoppedBy) =>
      done({
        ran: false,
        stoppedBy: by,
        failure,
        seconds: (performance.now() - caseStarted) / 1000,
      })
    if (meshFailure !== null) {
      done({
        ran: false,
        stoppedBy: "loadpath",
        failure: `not run, ${meshFailure.key} did not mesh: ${meshFailure.failure}`,
        seconds: 0,
      })
      continue
    }
    try {
      for (const [other, ids] of loadIds) {
        for (const id of ids) await exec({ cmd: "item.suppress", id, suppressed: other !== key })
      }
      const answered = staticSummaryOf(
        await withMeshLimit(meshLimitSeconds, () => exec({ cmd: "study.run" })),
      )
      if (!answered.ok) {
        failed(answered.failure, "harness")
        continue
      }
      const { summary } = answered
      elements = summary.mesh.elements
      const ours = summary.peaks.displacement.value
      if (ours === null) {
        failed(`refused: ${summary.verdict.headline}`, "loadpath")
        continue
      }
      done({
        ran: true,
        displacement: ours,
        vonMises: summary.peaks.vonMises.value,
        convergence: convergenceOf(summary),
        stress: c3d10.ok
          ? await stressAgreement(
              exec,
              bracket,
              candidates,
              neighbours,
              c3d10.cases[key],
              stressProbes,
            )
          : null,
        seconds: (performance.now() - caseStarted) / 1000,
      })
    } catch (error) {
      const failure = messageOf(error)
      failed(failure, stoppedBy(error))
      if (stoppedBy(error) === "loadpath" && stage(failure) === "mesh")
        meshFailure = { key, failure }
    }
  }
  return {
    id: model.id,
    meshSize,
    reference,
    failure: null,
    elements,
    importSeconds,
    cases,
    seconds: seconds(),
  }
}

/** Probe ours where the C3D10 reference is highest among `candidates` (indices into the field). */
/** How far a reference node may sit from its neighbours' median and still be compared. */
const REFERENCE_SMOOTHNESS = 0.15

const stressAgreement = async (
  exec: Exec,
  bracket: BracketFiles,
  candidates: readonly number[],
  neighbours: ReadonlyMap<number, readonly number[]>,
  reference: ReferenceCase,
  count: number,
): Promise<StressAgreement | null> => {
  const { field } = bracket
  const at = (i: number) => reference.vonMises.get(field.ids[i] ?? -1) ?? NaN
  const smooth = new Set(
    smoothNodes(
      candidates.map((i) => field.ids[i] ?? -1),
      reference.vonMises,
      neighbours,
      REFERENCE_SMOOTHNESS,
    ),
  )
  const usable = candidates.filter((i) => smooth.has(field.ids[i] ?? -1))
  const top = usable
    .filter((i) => Number.isFinite(at(i)))
    .toSorted((a, b) => at(b) - at(a))
    .slice(0, count)
  const matched: { loadpath: number; reference: number; error: number }[] = []
  for (const i of top) {
    const p = field.points[i]
    if (p === undefined) continue
    const probe = (await exec({ cmd: "results.probe", at: [...p] })) as PointProbe
    if (probe.trusted && probe.method === "interpolated") {
      const ref = at(i)
      matched.push({
        loadpath: probe.vonMises,
        reference: ref,
        error: (probe.vonMises - ref) / ref,
      })
    }
  }
  const hotspot = matched[0]
  if (hotspot === undefined) return null
  const errors = matched.map((m) => Math.abs(m.error))
  return {
    rough: candidates.length - usable.length,
    probed: top.length,
    trusted: matched.length,
    median: quantile(errors, 0.5),
    p90: quantile(errors, 0.9),
    hotspot,
  }
}
