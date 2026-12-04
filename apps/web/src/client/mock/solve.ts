import {
  type FaceId,
  type GoverningPoint,
  type MaterialProperties,
  type ResultLocation,
  type StaticSummary,
  type StressCriteria,
  type Vec3,
  formatPercent,
} from "@loadpath/contracts"
import type { ReadyStudy } from "@loadpath/session-core"
import {
  type Study,
  badgeOf,
  itemsOf,
  targetFaces,
  verdictDetail,
  verdictNotes,
  verdictOf,
} from "@loadpath/study"
import { type BracketModel, type BracketParams, bracketHoles, buildBracket } from "./bracket"
import { createFieldModel } from "./fields"

/*
 * The demo solver's numbers: believable (not exact) fields for the procedural L-bracket from a
 * beam model (fields.ts), laid out exactly like the server's result skin, and a ResultSummary
 * worded by study's builders (verdict, detail, notes, badge), as the server words its own.
 */

export interface MockSkin {
  readonly positions: Float32Array
  readonly indices: Uint32Array
  /** Gmsh-style face tag per triangle ("f12" → 12), as the server sends it. */
  readonly faceTags: Uint32Array
  readonly vonMises: Float32Array
  readonly displacement: Float32Array
  readonly displacementMagnitude: Float32Array
  readonly principal: Float32Array
  readonly safetyFactor: Float32Array | null
  readonly trusted: Uint8Array
}

export interface MockSolution {
  readonly summary: StaticSummary
  readonly skin: MockSkin
  readonly meshSize: number
}

const SF_CAP = 1000

export const faceTag = (f: FaceId): number => Number(f.slice(1))

/** Global element size the way the mock reads the study's mesh setting, mm. */
export function meshSizeFor(study: Study, t: number): number {
  const m = study.mesh.size
  if (m.preset === null) return Math.min(4, Math.max(0.8, m.size.value))
  if (m.preset === "coarse") return 4
  if (m.preset === "medium") return 2.6
  if (m.preset === "fine") return 1.25
  return Math.min(2.6, Math.max(1.2, t / 2))
}

const centroidOf = (model: BracketModel, faces: readonly FaceId[]): Vec3 => {
  let a = 0
  const c = [0, 0, 0]
  for (const f of faces) {
    const fi = model.index.faces.find((x) => x.id === f)
    if (!fi) continue
    a += fi.area
    for (let k = 0; k < 3; k++) c[k] = (c[k] ?? 0) + (fi.centroid[k] ?? 0) * fi.area
  }
  return a > 0 ? [(c[0] ?? 0) / a, (c[1] ?? 0) / a, (c[2] ?? 0) / a] : [0, 0, 0]
}

const areaOf = (model: BracketModel, faces: readonly FaceId[]) =>
  faces.reduce((a, f) => a + (model.index.faces.find((x) => x.id === f)?.area ?? 0), 0)

/** Resultant force and its centre, and the supports' centroid. */
function loadCase(study: Study, model: BracketModel) {
  const F = [0, 0, 0]
  const M = [0, 0, 0]
  let wsum = 0
  const density = study.material?.properties.density ?? 2.7e-9
  for (const l of itemsOf(study, "load")) {
    if (l.suppressed) continue
    const c = l.command
    const faces = l.target === null ? [] : targetFaces(l.target)
    let mag: number = c.value.value
    let at: Vec3 = c.kind === "remote" ? c.point : centroidOf(model, faces)
    let dir: Vec3
    if (c.kind === "pressure") {
      mag *= areaOf(model, faces)
      const fi = model.index.faces.find((x) => x.id === faces[0])
      const n: Vec3 = fi?.kind === "plane" ? fi.normal : [0, 0, 1]
      dir = [-n[0], -n[1], -n[2]]
    } else {
      dir = c.direction.vector
    }
    if (c.kind === "gravity") {
      mag = model.volume * density * mag
      at = [model.params.W / 2, model.params.L * 0.35, model.params.H * 0.3]
    }
    for (let k = 0; k < 3; k++) {
      F[k] = (F[k] ?? 0) + (dir[k] ?? 0) * mag
      M[k] = (M[k] ?? 0) + (at[k] ?? 0) * mag
    }
    wsum += mag
  }
  const at: Vec3 =
    wsum > 0 ? [(M[0] ?? 0) / wsum, (M[1] ?? 0) / wsum, (M[2] ?? 0) / wsum] : [0, 0, 0]
  const supports = itemsOf(study, "support")
    .filter((s) => !s.suppressed)
    .flatMap((s) => targetFaces(s.target))
  return {
    force: [F[0] ?? 0, F[1] ?? 0, F[2] ?? 0] as Vec3,
    at,
    support: centroidOf(model, supports),
  }
}

export function regionName(p: Vec3, g: BracketParams): string {
  const { t, r } = g
  if (Math.hypot(p[1] - t - r, p[2] - t - r) < r + 5 && p[1] < t + r + 5 && p[2] < t + r + 5) {
    return r > 0
      ? "the inside fillet between the base and the upright"
      : "the inside corner between the base and the upright"
  }
  for (const h of bracketHoles(g)) {
    const [c0, c1, c2] = h.center
    const onWall = h.axis === 1 ? p[1] <= t + 0.5 : p[2] <= t + 0.5
    const dd = h.axis === 1 ? Math.hypot(p[0] - c0, p[2] - c2) : Math.hypot(p[0] - c0, p[1] - c1)
    if (dd < h.d * 0.9 && onWall) return `the edge of ${h.name}`
  }
  if (p[1] > g.L - 6) return "the free end of the base"
  if (p[2] <= t + 0.5 && p[1] > t) return "the base"
  return "the upright"
}

/** Solve the ready study on its bracket, judged by its stress criteria (only static runs here). */
export function solveMock(
  ready: ReadyStudy,
  criteria: StressCriteria,
  params: BracketParams,
  seq: number,
): MockSolution {
  const { study, material } = ready
  const model = buildBracket(params, 2)
  const lc = loadCase(study, model)
  const h = meshSizeFor(study, params.t)
  const fm = createFieldModel(params, { ...lc, E: material.properties.E })
  const tess = buildBracket(params, h).tessellation
  const nv = tess.positions.length / 3
  const vm = new Float32Array(nv)
  const disp = new Float32Array(nv * 3)
  const dmag = new Float32Array(nv)
  const principal = new Float32Array(nv * 3)
  const yieldStress = material.properties.yield
  const sf = yieldStress === null ? null : new Float32Array(nv)
  const trusted = new Uint8Array(nv)
  const singularZone = Math.max(3, 2 * h)
  const cornerActive = params.r === 0 && Math.abs(fm.nominalCornerStress) > 1e-6
  let peakAll = { v: -1, i: 0 }
  let peakTrusted = { v: -1, i: 0 }
  let peakDisp = { v: -1, i: 0 }
  let lowTrusted = { v: Infinity, i: 0 }
  let lowDisp = { v: Infinity, i: 0 }
  const pos = (i: number): Vec3 => [
    tess.positions[i * 3] ?? 0,
    tess.positions[i * 3 + 1] ?? 0,
    tess.positions[i * 3 + 2] ?? 0,
  ]
  for (let i = 0; i < nv; i++) {
    const p = pos(i)
    const v = fm.vonMises(p, h)
    const d = fm.displacement(p)
    vm[i] = v
    disp.set(d, i * 3)
    const dm = Math.hypot(...d)
    dmag[i] = dm
    principal.set([v, 0, -v * 0.1], i * 3)
    if (sf !== null && yieldStress !== null)
      sf[i] = v > 1e-9 ? Math.min(SF_CAP, yieldStress / v) : SF_CAP
    const singular = cornerActive && fm.cornerDistance(p) < singularZone
    trusted[i] = singular ? 0 : 1
    if (v > peakAll.v) peakAll = { v, i }
    if (!singular && v > peakTrusted.v) peakTrusted = { v, i }
    if (dm > peakDisp.v) peakDisp = { v: dm, i }
    if (!singular && v < lowTrusted.v) lowTrusted = { v, i }
    if (dm < lowDisp.v) lowDisp = { v: dm, i }
  }
  const faceTags = new Uint32Array(tess.triangleFace.length)
  tess.triangleFace.forEach((fi, t) => {
    faceTags[t] = faceTag(tess.faceIds[fi] ?? ("f0" as FaceId))
  })

  /** The face a skin vertex lies on: the first triangle that uses it. */
  const faceOfVertex = (vertex: number): FaceId => {
    for (let t = 0; t * 3 < tess.indices.length; t++)
      if ([0, 1, 2].some((k) => tess.indices[t * 3 + k] === vertex))
        return tess.faceIds[tess.triangleFace[t] ?? 0] ?? ("f0" as FaceId)
    return "f0" as FaceId
  }

  const singularities: StaticSummary["singularities"][number][] = []
  if (cornerActive) {
    const at = pos(peakAll.i)
    const growth = (fm.vonMises(at, h / 2) / Math.max(1e-9, fm.vonMises(at, h)) - 1) * 100
    singularities.push({
      at,
      region: "the inside corner between the base and the upright",
      growthPct: Math.round(growth),
      why: "The corner is perfectly sharp, so its stress keeps rising as the mesh gets finer. The real value depends on the corner radius.",
      advice: "Add a fillet of 2 mm or more in SolidCraft and run again.",
    })
  }
  const supports = itemsOf(study, "support").filter((s) => !s.suppressed)
  const supportArea =
    areaOf(
      model,
      supports.flatMap((s) => targetFaces(s.target)),
    ) || 1
  const eqErr = 0.00012 + ((seq * 37) % 17) / 100000
  const reactions = supports.map((s, i) => {
    const share = areaOf(model, targetFaces(s.target)) / supportArea
    const wobble = 1 + (i % 2 === 0 ? 1 : -1) * eqErr * 0.5
    const force: Vec3 = [
      -lc.force[0] * share * wobble,
      -lc.force[1] * share * wobble,
      -lc.force[2] * share * wobble,
    ]
    return { itemId: s.id, name: s.command.name ?? s.id, force, magnitude: Math.hypot(...force) }
  })
  const elements = Math.round(model.volume / (h ** 3 / 8.5))
  const totalMag = Math.hypot(...lc.force)
  const summary = judge({
    criteria,
    material: material.properties,
    trustedPeak: peakTrusted.v,
    weakest: {
      at: pos(peakTrusted.i),
      region: regionName(pos(peakTrusted.i), params),
      faces: [faceOfVertex(peakTrusted.i)],
    },
    dispPeak: peakDisp.v,
    dispAt: pos(peakDisp.i),
    dispRegion: regionName(pos(peakDisp.i), params),
    vmMin: {
      value: lowTrusted.v,
      at: pos(lowTrusted.i),
      region: regionName(pos(lowTrusted.i), params),
    },
    dispMin: { value: lowDisp.v, at: pos(lowDisp.i), region: regionName(pos(lowDisp.i), params) },
    singularities,
    reactions,
    applied: lc.force,
    mesh: { nodes: Math.round(elements * 1.62), elements, size: h },
    eqErrPct: totalMag > 0 ? eqErr * 100 : 0,
  })
  return {
    summary,
    meshSize: h,
    skin: {
      positions: tess.positions,
      indices: tess.indices,
      faceTags,
      vonMises: vm,
      displacement: disp,
      displacementMagnitude: dmag,
      principal,
      safetyFactor: sf,
      trusted,
    },
  }
}

export interface JudgeInput {
  readonly criteria: StressCriteria
  readonly material: MaterialProperties
  readonly trustedPeak: number
  /** Where the trusted peak is: the governing point. */
  readonly weakest: GoverningPoint
  readonly dispPeak: number
  readonly dispAt: Vec3
  readonly dispRegion: string
  readonly vmMin: ResultLocation
  readonly dispMin: ResultLocation
  readonly singularities: StaticSummary["singularities"]
  readonly reactions: StaticSummary["reactions"]
  readonly applied: Vec3
  readonly mesh: StaticSummary["mesh"]
  readonly eqErrPct: number
}

/** Verdict and quality block from the peaks and the study's criteria. */
export function judge(i: JudgeInput): StaticSummary {
  const yieldStress = i.material.yield
  const sfMin = yieldStress !== null && i.trustedPeak > 0 ? yieldStress / i.trustedPeak : null
  // The same verdict builder as the server: outcome, headline and pass.
  const verdict = verdictOf({
    criteria: i.criteria,
    minSf: sfMin,
    displacement: i.dispPeak,
    peakVonMises: i.trustedPeak,
    material: i.material,
  })
  const target = i.criteria.targetSafetyFactor
  const detail = verdictDetail({
    weakest: { vonMises: i.trustedPeak, point: i.weakest },
    displacement: i.dispPeak,
    displacementRegion: i.dispRegion,
    material: i.material,
  })
  const { notes, fix } = verdictNotes({ criteria: i.criteria, material: i.material })
  const growth = i.singularities[0]?.growthPct ?? 0
  const checks: StaticSummary["quality"]["checks"] = [
    {
      id: "equilibrium",
      status: i.eqErrPct <= 0.1 ? "pass" : "fail",
      message: `Reactions balance the applied loads within ${formatPercent(i.eqErrPct)}.`,
      value: i.eqErrPct,
    },
    {
      id: "mesh",
      status: "pass",
      message: "Mesh quality is good: worst scaled Jacobian 0.41, 0.2% of elements below 0.2.",
      value: 0.41,
    },
    i.singularities.length > 0
      ? {
          id: "singularity",
          status: "warn",
          message: `1 singularity at the inside corner: its peak grew ${growth}% on refinement and is excluded.`,
          value: growth,
        }
      : {
          id: "singularity",
          status: "pass",
          message: "No singular hot spots. Peaks are stable under local refinement.",
        },
    {
      id: "convergence",
      status: "pass",
      message: "The trusted peak changed 1.6% under local refinement.",
      value: 1.6,
    },
    { id: "rigidBody", status: "pass", message: "All rigid-body motion is restrained." },
  ]
  const badge = badgeOf(checks)
  return {
    analysis: "static",
    status: badge !== "green" || i.material.printed ? "warning" : "ok",
    verdict: { ...verdict, detail, notes: [...notes], ...(fix === undefined ? {} : { fix }) },
    quality: { badge, checks },
    peaks: {
      governing: i.weakest,
      vonMises: {
        value: i.trustedPeak,
        unit: "MPa",
        trusted: true,
        min: i.vmMin,
      },
      displacement: {
        value: i.dispPeak,
        unit: "mm",
        at: i.dispAt,
        region: i.dispRegion,
        min: i.dispMin,
      },
      safetyFactor: { min: sfMin, target },
    },
    reactions: i.reactions,
    appliedTotal: i.applied,
    mesh: i.mesh,
    singularities: i.singularities,
    limits: {
      yield: i.material.yield,
      maxDisplacement:
        i.criteria.maxDisplacement === null
          ? null
          : { value: i.criteria.maxDisplacement.value, text: i.criteria.maxDisplacement.text },
    },
    units: { length: "mm", force: "N", stress: "MPa" },
  }
}
