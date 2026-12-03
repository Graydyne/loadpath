import { mkdir, rm } from "node:fs/promises"
import type { ResultSummary } from "@loadpath/contracts"
import { type PointProbe, type Session, createSession } from "@loadpath/server"
import { BENCH_AUTHOR } from "./run.ts"
import {
  type BracketFiles,
  type Coupling,
  LOAD_CASES,
  type LoadCaseKey,
  type Vec3,
} from "./simjeb-data.ts"

/*
 * One SimJEB bracket through the product: import its STEP file, find the faces OptiStruct's
 * couplings act on, fix the four bolt holes, load the pin holes with a remote force (OptiStruct's
 * RBE3 is the same distributing coupling) for each of the four load cases, and compare with the
 * reference field. A tier 3 cross-check: the reference is another solver on another mesh (linear
 * tetrahedra), not ground truth.
 */

export interface LoadCaseResult {
  readonly key: LoadCaseKey
  readonly failure: string | null
  /** Peak displacement magnitude, ours and OptiStruct's. */
  readonly displacement: {
    readonly loadpath: number
    readonly reference: number
    readonly error: number
  } | null
  /**
   * Von Mises at the reference's most stressed surface nodes away from the supports and the pin,
   * where our probe is trusted (outside every excluded singular region).
   */
  readonly stress: {
    readonly probed: number
    readonly trusted: number
    /** Median and 90th percentile of |ours − reference| / reference over the trusted probes. */
    readonly median: number
    readonly p90: number
  } | null
  readonly seconds: number
}

export interface BracketRun {
  readonly id: number
  readonly meshSize: string
  readonly failure: string | null
  readonly elements: number | null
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

/**
 * The STEP faces a coupling acts on: each sampled coupling node votes for the face it lies on
 * when exactly one face is within 0.05 mm (nodes on an edge touch two faces and do not vote).
 */
const couplingFaces = async (exec: Exec, coupling: Coupling): Promise<string[]> => {
  const stride = Math.max(1, Math.floor(coupling.nodes.length / 40))
  const votes = new Map<string, number>()
  for (let i = 0; i < coupling.nodes.length; i += stride) {
    const p = coupling.nodes[i]
    if (p === undefined) continue
    const found = (await exec({
      cmd: "geometry.query",
      query: { kind: "face", near: [...p], count: 3 },
    })) as { matches: { faces: string[]; distance?: number }[] }
    const touching = found.matches.filter((m) => (m.distance ?? Infinity) < 0.05)
    const face = touching.length === 1 ? touching[0]?.faces[0] : undefined
    if (face !== undefined) votes.set(face, (votes.get(face) ?? 0) + 1)
  }
  return [...votes].filter(([, n]) => n >= 2).map(([face]) => face)
}

export const runBracket = async (
  bracket: BracketFiles,
  meshSize: string,
  scratchDir: string,
  stressProbes = 60,
): Promise<BracketRun> => {
  const started = performance.now()
  const seconds = () => (performance.now() - started) / 1000
  await rm(scratchDir, { recursive: true, force: true })
  await mkdir(scratchDir, { recursive: true })
  const session: Session = createSession({ workDir: bracket.dir, scratchDir })
  const exec: Exec = async (command) => {
    const r = await session.execute(command, BENCH_AUTHOR)
    if (!r.ok) {
      throw new Error(
        `${(command as { cmd: string }).cmd}: ${r.error.code}: ${r.error.message.split("\n")[0]}`,
      )
    }
    return r.value
  }
  const failed = (failure: string): BracketRun => ({
    id: bracket.model.id,
    meshSize,
    failure,
    elements: null,
    cases: [],
    seconds: seconds(),
  })
  const { model, field } = bracket
  const loadIds = new Map<LoadCaseKey, string[]>()
  try {
    await exec({ cmd: "geometry.import", path: "part.step" })
    await exec({
      cmd: "material.assign",
      custom: {
        name: "Ti-6Al-4V (SimJEB)",
        E: `${model.material.E} MPa`,
        nu: model.material.nu,
        density: `${model.material.density} t/mm^3`,
      },
    })
    const boltFaces = (await Promise.all(model.bolts.map((b) => couplingFaces(exec, b)))).flat()
    const pinFaces = await couplingFaces(exec, model.pin)
    if (boltFaces.length < 4 || pinFaces.length === 0) {
      return failed(
        `could not find the coupled faces in the STEP file (bolts: ${boltFaces.length}, pin: ${pinFaces.length})`,
      )
    }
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
        })) as { id: string }
        ids.push(added.id)
      }
      loadIds.set(key, ids)
    }
    await exec({ cmd: "mesh.set", size: meshSize })
  } catch (error) {
    return failed(error instanceof Error ? error.message : String(error))
  }

  // Reference probes: the most stressed surface nodes at least 15 mm from every bolt centre and
  // 30 mm from the pin centre (outside the couplings and their local stress fields).
  const away = (p: Vec3) =>
    model.bolts.every((b) => norm(sub(p, b.centre)) > 15) && norm(sub(p, model.pin.centre)) > 30
  const candidates = field.points
    .map((p, i) => i)
    .filter((i) => field.surface[i] && away(field.points[i] ?? [0, 0, 0]))

  const cases: LoadCaseResult[] = []
  let elements: number | null = null
  for (const { key } of LOAD_CASES) {
    const caseStarted = performance.now()
    const caseFailed = (failure: string): LoadCaseResult => ({
      key,
      failure,
      displacement: null,
      stress: null,
      seconds: (performance.now() - caseStarted) / 1000,
    })
    try {
      for (const [other, ids] of loadIds) {
        for (const id of ids) await exec({ cmd: "item.suppress", id, suppressed: other !== key })
      }
      await exec({ cmd: "study.run" })
      const summary = (await exec({ cmd: "results.summary" })) as ResultSummary
      elements = summary.mesh.elements
      const ours = summary.peaks.displacement.value
      if (ours === null) {
        cases.push(caseFailed(`refused: ${summary.verdict.headline}`))
        continue
      }
      const reference = field.displacement[key].reduce((a, b) => Math.max(a, b), 0)
      const stress = field.stress[key]
      const top = candidates
        .toSorted((a, b) => (stress[b] ?? 0) - (stress[a] ?? 0))
        .slice(0, stressProbes)
      const errors: number[] = []
      for (const i of top) {
        const p = field.points[i]
        const ref = stress[i]
        if (p === undefined || ref === undefined) continue
        const probe = (await exec({ cmd: "results.probe", at: [...p] })) as PointProbe
        if (probe.trusted && probe.method === "interpolated") {
          errors.push(Math.abs(probe.vonMises - ref) / ref)
        }
      }
      cases.push({
        key,
        failure: null,
        displacement: { loadpath: ours, reference, error: (ours - reference) / reference },
        stress:
          errors.length === 0
            ? null
            : {
                probed: top.length,
                trusted: errors.length,
                median: quantile(errors, 0.5),
                p90: quantile(errors, 0.9),
              },
        seconds: (performance.now() - caseStarted) / 1000,
      })
    } catch (error) {
      cases.push(caseFailed(error instanceof Error ? error.message : String(error)))
    }
  }
  return { id: model.id, meshSize, failure: null, elements, cases, seconds: seconds() }
}
