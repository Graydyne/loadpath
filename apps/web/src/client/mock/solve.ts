import {
  type FaceId,
  type GoverningPoint,
  type MaterialProperties,
  type ResultLocation,
  type StaticSummary,
  type StressCriteria,
  type Vec3,
  formatPercent,
  type PreviousRun,
  type RunInfo,
  type ToolVersions,
  VersionSchema,
  runInfo,
  Vec3Schema,
  smallMotion,
} from "@loadpath/contracts"
import type { ReadyStudy } from "@loadpath/session-core"
import {
  LOAD_STUDY,
  type Study,
  concluded,
  itemsOf,
  loadDirection,
  loadedGeometry,
  studyMaterials,
  targetFaces,
  verdictDetail,
  verdictNotes,
  verdictOf,
} from "@loadpath/study"
import { Result, Schema } from "effect"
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
  /** Element (unaveraged) von Mises: never below the averaged value. */
  readonly vonMisesElement: Float32Array
  /** The error indicator, a ratio to the part's mean stress. */
  readonly error: Float32Array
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
function meshSizeFor(study: Study, t: number): number {
  const m = study.mesh.size
  if (m.preset === null) return Math.min(4, Math.max(0.8, m.size.value))
  if (m.preset === "coarse") return 4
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

/** A point given as coordinates (a load off the part), not as a place on it. */
const isPoint = Schema.is(Vec3Schema)

/** Resultant force and its centre, and the supports' centroid. */
function loadCase(study: Study, model: BracketModel) {
  const F = [0, 0, 0]
  const M = [0, 0, 0]
  let wsum = 0
  const density = studyMaterials(study)[0]?.properties.density ?? 2.7e-9
  for (const l of itemsOf(study, "load")) {
    if (l.suppressed) continue
    const c = l.command
    const { acts, way } = LOAD_STUDY[c.kind]
    const faces = l.target === null ? [] : targetFaces(l.target)
    let mag: number = c.value.value
    let at: Vec3 =
      acts === "point" && "point" in c && isPoint(c.point) ? c.point : centroidOf(model, faces)
    let dir: Vec3
    if (way === "normal") {
      mag *= areaOf(model, faces)
      const fi = model.index.faces.find((x) => x.id === faces[0])
      const n: Vec3 = fi?.kind === "plane" ? fi.normal : [0, 0, 1]
      dir = [-n[0], -n[1], -n[2]]
    } else {
      // A direction taken from the part, worked out as the server would; none gives no load.
      const d = loadDirection(l, loadedGeometry(study))
      if (d === null || Result.isFailure(d)) continue
      dir = d.success.direction.vector
    }
    if (acts === "body") {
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

function regionName(p: Vec3, g: BracketParams): string {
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
/** The tools the demo stands in for: the versions a desktop bundle ships. */
export const DEMO_TOOL_VERSIONS: ToolVersions = {
  loadpath: VersionSchema.make("0.0.0"),
  ccx: VersionSchema.make("2.24"),
  linearSolvers: ["pastix", "spooles", "iterative-scaling"],
  gmsh: VersionSchema.make("4.15.2"),
  occ: VersionSchema.make("8.0.2"),
}

const demoRun = (meshSize: number, previous: PreviousRun | null): RunInfo =>
  runInfo(
    {
      loadpath: DEMO_TOOL_VERSIONS.loadpath,
      ccx: VersionSchema.make("2.24"),
      linearSolver: "pastix",
      gmsh: VersionSchema.make("4.15.2"),
      occ: VersionSchema.make("8.0.2"),
      elementType: "C3D10",
      meshSize,
    },
    previous,
  )

export function solveMock(
  ready: ReadyStudy,
  criteria: StressCriteria,
  params: BracketParams,
  seq: number,
  previous: PreviousRun | null,
): MockSolution {
  const { study } = ready
  // The mock solves one part: its first body's material.
  const material = ready.bodies[0].material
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
  // Element values and the error estimate stand in for the server's patch recovery: the stress
  // the next mesh would give, against this one's.
  const vmElement = new Float32Array(nv)
  const error = new Float32Array(nv)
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
    const finer = fm.vonMises(p, h / 2)
    vmElement[i] = Math.max(v, finer)
    error[i] = Math.abs(finer - v)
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
  const meanVm = vm.reduce((a, b) => a + b, 0) / Math.max(1, nv)
  for (let i = 0; i < nv; i++) error[i] = meanVm > 0 ? (error[i] ?? 0) / meanVm : 0
  /** The largest trusted value of a field, located: the summary's peak for its plot. */
  const trustedMax = (field: Float32Array) => {
    let best = -1
    for (let i = 0; i < nv; i++)
      if (trusted[i] === 1 && (best < 0 || (field[i] ?? 0) > (field[best] ?? 0))) best = i
    return best < 0
      ? undefined
      : { value: field[best] ?? 0, at: pos(best), region: regionName(pos(best), params) }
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
    const first = fm.vonMises(at, h)
    const refined = fm.vonMises(at, h / 2)
    const growth = (refined / Math.max(1e-9, first) - 1) * 100
    singularities.push({
      at,
      name: "a sharp corner",
      region: "the inside corner between the base and the upright",
      growthPct: Math.round(growth),
      stress: { first, refined },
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
  const judged = judge({
    criteria,
    material: material.properties,
    trustedPeak: peakTrusted.v,
    weakest: {
      at: pos(peakTrusted.i),
      region: regionName(pos(peakTrusted.i), params),
      faces: [faceOfVertex(peakTrusted.i)],
    },
    dispPeak: peakDisp.v,
    partSize: Math.hypot(params.W, params.L, params.H),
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
    run: demoRun(h, previous),
    eqErrPct: totalMag > 0 ? eqErr * 100 : 0,
    belowTarget: shareBelow(sf, trusted, criteria.targetSafetyFactor),
  })
  const elementPeak = trustedMax(vmElement)
  const errorPeak = trustedMax(error)
  const summary: StaticSummary = {
    ...judged,
    peaks: {
      ...judged.peaks,
      ...(elementPeak === undefined ? {} : { vonMisesElement: elementPeak }),
      ...(errorPeak === undefined ? {} : { error: errorPeak }),
    },
  }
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
      vonMisesElement: vmElement,
      error,
      trusted,
    },
  }
}

/** The share of trusted vertices whose safety factor is below the target, or 1 without one. */
const shareBelow = (sf: Float32Array | null, trusted: Uint8Array, target: number | null) => {
  if (sf === null) return 0
  let all = 0
  let below = 0
  for (let i = 0; i < sf.length; i++) {
    if (trusted[i] !== 1) continue
    all += 1
    if ((sf[i] ?? 0) < (target ?? 1)) below += 1
  }
  return all > 0 ? below / all : 0
}

export interface JudgeInput {
  readonly criteria: StressCriteria
  readonly material: MaterialProperties
  readonly trustedPeak: number
  /** Where the trusted peak is: the governing point. */
  readonly weakest: GoverningPoint
  readonly dispPeak: number
  /** The part's bounding-box diagonal, mm. */
  readonly partSize: number
  readonly dispAt: Vec3
  readonly dispRegion: string
  readonly vmMin: ResultLocation
  readonly dispMin: ResultLocation
  readonly singularities: StaticSummary["singularities"]
  readonly reactions: StaticSummary["reactions"]
  readonly applied: Vec3
  readonly mesh: StaticSummary["mesh"]
  readonly run: RunInfo
  readonly eqErrPct: number
  /** The share of the trusted part below the target (or 1); the demo counts skin vertices. */
  readonly belowTarget: number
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
    motion: smallMotion(i.dispPeak, i.partSize),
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
  const final = concluded(
    { ...verdict, detail, notes: [...notes], ...(fix === undefined ? {} : { fix }) },
    checks,
  )
  return {
    analysis: "static",
    status: final.badge !== "green" || i.material.printed ? "warning" : "ok",
    verdict: final.verdict,
    quality: final.quality,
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
      safetyFactor: { min: sfMin, target, belowTarget: sfMin === null ? null : i.belowTarget },
    },
    reactions: i.reactions,
    appliedTotal: i.applied,
    mesh: i.mesh,
    run: i.run,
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
