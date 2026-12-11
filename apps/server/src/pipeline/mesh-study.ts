import { join } from "node:path"
import {
  type LoadpathError,
  type MeshStudy,
  type MeshStudyMesh,
  type MeshStudyQuantity,
  type MeshStudyQuantityName,
  type MeshStudyRegion,
  type StaticSummary,
  type Vec3,
  commandText,
  formatCount,
  formatNumber,
  loadpathError,
  staticSummaryOf,
} from "@loadpath/contracts"
import {
  type MesherError,
  type SizeClamp,
  type VolumeMesh,
  mesh as meshStep,
  sizeFactorClamps,
} from "@loadpath/mesher-gmsh"
import { type SolverError, solveLinearStatic } from "@loadpath/solver-calculix"
import { type Three, meshStudyOf, safetyFactorStudyOf, unavailableQuantity } from "@loadpath/study"
import { meshValuesText } from "@loadpath/text"
import type { ToolServices } from "@loadpath/tools"
import { Effect, type Layer, Result } from "effect"
import { spanOver, surfaceNodes } from "./extremes.ts"
import { displacementMagnitude } from "./fields.ts"
import { meshingError } from "./mesh-preview.ts"
import { nearestNode, nodeAt } from "./regions.ts"
import { type ReadyStudy, boundaryFaces, meshPlan, solveRequest } from "./request.ts"
import { type Analysis, type MeshBasis, type Solution, fromAdapter } from "./run.ts"
import {
  type ExclusionZone,
  distinctSingular,
  elementSizeAround,
  exclusionZones,
  featureAnchors,
  insideZone,
  maskOutside,
} from "./singularity.ts"

/*
 * The mesh-independence study (spec 33): the verdict's numbers on three meshes made from the
 * verdict mesh's own size field multiplied by r and r² (or divided, for the finer triplet), read
 * over the same trusted region on every mesh, and judged by the Grid Convergence Index
 * (packages/study gci.ts). The singularity check is not run again: the verdict mesh's excluded
 * regions are geometric (a distance from a feature), so they are applied by position to the other
 * meshes, and the three values are values of one functional.
 */

/** The refinement ratio between neighbouring meshes (Celik et al. ask for more than 1.3). */
const RATIO = 1.5
/** A finer study's finest mesh may have at most this many times the verdict mesh's nodes. */
const FINER_NODE_CAP = 8
/** Fewer elements than this round the hole or fillet at the weakest spot: not resolved. */
const FEATURE_ELEMENTS = 6
/** The measuring ball's radius, in local element sizes of the coarsest mesh. */
const MEASURING_SIZES = 2
/** A region study's ball (spec 31's rule): 4 × the feature radius, at least 6 local sizes. */
const REGION_FEATURE_RADII = 4
const REGION_ELEMENT_SIZES = 6

export interface MeshStudyInput {
  /** The verdict's run: its summary and solution, as published. */
  readonly analysis: Analysis
  readonly region: MeshStudyRegion
  readonly finer: boolean
  /** Absolute path of the study's STEP file. */
  readonly stepPath: string
  readonly workDir: string
  /** Which extra mesh (0 or 1, in the order they are made), its stage and how far into it. */
  readonly onProgress: (mesh: 0 | 1, stage: "meshing" | "solving", within: number) => void
  readonly signal: AbortSignal
  readonly tools: Layer.Layer<ToolServices>
}

/** One mesh's numbers: what the study reads from it. */
interface StudyMesh {
  readonly mesh: VolumeMesh
  readonly vonMises: Float64Array
  readonly displacement: Float64Array
  /** Equivalent plastic strain per node; null without plasticity. */
  readonly plasticStrain: Float64Array | null
  readonly factor: number
  readonly nodes: number
  readonly elements: number
}

const unavailable = (message: string, fix: string): LoadpathError =>
  loadpathError("MeshStudyUnavailable", message, fix)

const RUN_AGAIN = `Run the study first (${commandText({ cmd: "study.run" })}), then check mesh independence.`

/** The verdict's static run, with what a study needs. */
interface VerdictRun {
  readonly summary: StaticSummary
  readonly solution: Solution
  readonly basis: MeshBasis
  readonly ready: ReadyStudy
}

/** The verdict's static run with what a study needs, or why there is none. */
const verdictRun = (analysis: Analysis): Result.Result<VerdictRun, LoadpathError> => {
  const summary = staticSummaryOf(analysis.summary)
  if (summary === null)
    return Result.fail(
      unavailable(
        "A mesh-independence study checks a static study's stress and displacement; this study is not static.",
        "Use it on a static study.",
      ),
    )
  const solution = analysis.solution
  if (summary.status === "refused" || solution === null)
    return Result.fail(
      unavailable("The last run was refused, so it has no numbers to check.", RUN_AGAIN),
    )
  if (solution.basis === null)
    return Result.fail(
      unavailable(
        "These results were kept by an earlier Loadpath that did not record how their mesh was made.",
        RUN_AGAIN,
      ),
    )
  return Result.succeed({ summary, solution, basis: solution.basis, ready: analysis.ready })
}

const runTool = <A, E extends MesherError | SolverError>(
  effect: Effect.Effect<A, E, ToolServices>,
  input: MeshStudyInput,
): Promise<Result.Result<A, E>> =>
  Effect.runPromise(Effect.result(effect).pipe(Effect.provide(input.tools)), {
    signal: input.signal,
  })

/** Corner volume of element `e`, mm³. */
const elementVolume = (mesh: VolumeMesh, e: number): number => {
  const corner = (k: number): Vec3 => nodeAt(mesh, mesh.elements[10 * e + k] ?? 0)
  const a = corner(0)
  const edge = (k: number): Vec3 => {
    const p = corner(k)
    return [p[0] - a[0], p[1] - a[1], p[2] - a[2]]
  }
  const u = edge(1)
  const v = edge(2)
  const w = edge(3)
  const det =
    u[0] * (v[1] * w[2] - v[2] * w[1]) -
    u[1] * (v[0] * w[2] - v[2] * w[0]) +
    u[2] * (v[0] * w[1] - v[1] * w[0])
  return Math.abs(det) / 6
}

/**
 * Celik et al.'s effective size, h = (Σ ΔVᵢ / N)^(1/3), over the elements whose centroid lies in
 * `ball`, or over the whole part.
 */
const effectiveSize = (
  mesh: VolumeMesh,
  ball: { readonly center: Vec3; readonly radius: number } | null,
): number => {
  let volume = 0
  let count = 0
  const elements = mesh.elements.length / 10
  for (let e = 0; e < elements; e++) {
    if (ball !== null) {
      let x = 0
      let y = 0
      let z = 0
      for (let k = 0; k < 4; k++) {
        const p = nodeAt(mesh, mesh.elements[10 * e + k] ?? 0)
        x += p[0] / 4
        y += p[1] / 4
        z += p[2] / 4
      }
      const r = ball.radius
      const [cx, cy, cz] = ball.center
      if ((x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2 > r * r) continue
    }
    volume += elementVolume(mesh, e)
    count += 1
  }
  return count === 0 ? effectiveSize(mesh, null) : Math.cbrt(volume / count)
}

/** The largest surface value of `field` among nodes `mask` marks 1; null when none is. */
const surfaceMax = (mesh: VolumeMesh, field: Float64Array, mask?: Uint8Array): number | null =>
  spanOver(mesh, field, surfaceNodes(mesh), mask)?.max.value ?? null

const clampWords = (clamp: SizeClamp): string =>
  clamp.kind === "thinWall"
    ? `the coarse mesh's ${formatNumber(clamp.size, 2)} mm elements would be more than twice as long as a ${formatNumber(clamp.thickness, 2)} mm wall is thick`
    : `the finest mesh would need about ${formatCount(clamp.elements)} elements, above the automatic mesh's budget of ${formatCount(clamp.budget)}`

/** The radius of the round face the governing point lies on (a hole or fillet), else null. */
const roundRadius = (ready: ReadyStudy, summary: StaticSummary): number | null => {
  const face = summary.peaks.governing?.faces[0]
  const info = face === undefined ? undefined : ready.geometry.faces.get(face)
  return info !== undefined && (info.kind === "cylinder" || info.kind === "sphere")
    ? info.radius
    : null
}

interface Plan {
  readonly direction: MeshStudy["direction"]
  readonly factors: readonly [number, number]
  /** Why the coarser triplet was not used; null when it was, or when finer was asked for. */
  readonly reason: string | null
}

const COARSER: Plan = { direction: "coarser", factors: [RATIO, RATIO ** 2], reason: null }
const FINER: Plan = { direction: "finer", factors: [1 / RATIO, 1 / RATIO ** 2], reason: null }

type Meshed = Effect.Success<ReturnType<typeof meshStep>>

/** An extra mesh of the study, made and not yet solved. */
interface Made {
  readonly dir: string
  readonly factor: number
  readonly meshed: Meshed
}

/** Both extra meshes, or the mesher's reason one would not fit on this machine. */
type Pair =
  | { readonly kind: "made"; readonly meshes: readonly [Made, Made] }
  | { readonly kind: "tooLarge"; readonly message: string }

const joined = (a: string | null, b: string): string => (a === null ? b : `${a} ${b}`)

const REGION_HINT = 'Check a region around the weakest spot instead (region "peak").'

/**
 * The whole study. Fails only when there is nothing to study (no up-to-date static results) or a
 * tool failed; a study that cannot give a number has every quantity "unavailable", with the reason.
 */
export const runMeshStudy = async (
  input: MeshStudyInput,
): Promise<Result.Result<MeshStudy, LoadpathError>> => {
  const verdict = verdictRun(input.analysis)
  if (Result.isFailure(verdict)) return Result.fail(verdict.failure)
  const { summary, solution, basis, ready } = verdict.success
  const fineMesh = solution.solved.mesh
  const governing = summary.peaks.governing
  if (input.region === "peak" && governing === null)
    return Result.fail(
      unavailable(
        "A region study is centred on the weakest spot, and these results have no trusted peak stress.",
        `Study the whole part instead (${commandText({ cmd: "study.converge" })}).`,
      ),
    )
  const timings = { meshMs: 0, solveMs: 0 }
  const radius = roundRadius(ready, summary)
  const ball =
    input.region === "peak" && governing !== null
      ? {
          center: governing.at,
          radius: Math.max(
            REGION_FEATURE_RADII * (radius ?? 0),
            REGION_ELEMENT_SIZES *
              elementSizeAround(fineMesh, nearestNode(fineMesh, governing.at), basis.globalSize),
          ),
        }
      : null
  const patches = meshPlan(ready).patches
  const fineElements = summary.mesh.elements

  const meshAt = async (
    index: 0 | 1,
    factor: number,
  ): Promise<Result.Result<Made | string, LoadpathError>> => {
    input.onProgress(index, "meshing", 0)
    const started = performance.now()
    const dir = join(input.workDir, `mesh-${index + 1}`)
    const made = await runTool(
      meshStep({
        stepPath: input.stepPath,
        workDir: dir,
        globalSize: basis.globalSize,
        refinements: basis.refinements,
        patches,
        order: 2,
        part: ready.geometry.index,
        sizeFactor: factor,
        curvatureFloor: basis.curvatureFloor,
        ...(ball === null ? {} : { sizeBall: { center: ball.center, radius: ball.radius } }),
      }),
      input,
    )
    timings.meshMs += performance.now() - started
    if (Result.isSuccess(made)) return Result.succeed({ dir, factor, meshed: made.success })
    // Too large for this machine is an answer (no study), not a failure of the tools.
    return made.failure.code === "MeshTooLarge"
      ? Result.succeed(made.failure.message)
      : Result.fail(meshingError(made.failure, ready.geometry))
  }

  const meshBoth = async (plan: Plan): Promise<Result.Result<Pair, LoadpathError>> => {
    const first = await meshAt(0, plan.factors[0])
    if (Result.isFailure(first)) return Result.fail(first.failure)
    if (typeof first.success === "string")
      return Result.succeed({ kind: "tooLarge", message: first.success })
    const second = await meshAt(1, plan.factors[1])
    if (Result.isFailure(second)) return Result.fail(second.failure)
    if (typeof second.success === "string")
      return Result.succeed({ kind: "tooLarge", message: second.success })
    return Result.succeed({ kind: "made", meshes: [first.success, second.success] })
  }

  const solveAt = async (
    index: 0 | 1,
    made: Made,
  ): Promise<Result.Result<StudyMesh, LoadpathError>> => {
    const { mesh: volume, patches: regions, quality } = made.meshed
    const mapped = solveRequest(ready, volume, made.dir, regions)
    if (Result.isFailure(mapped)) return Result.fail(mapped.failure)
    input.onProgress(index, "solving", 0)
    const started = performance.now()
    const solved = await runTool(solveLinearStatic(mapped.success.request), input)
    timings.solveMs += performance.now() - started
    if (Result.isFailure(solved)) return Result.fail(fromAdapter(solved.failure))
    return Result.succeed({
      mesh: volume,
      vonMises: solved.success.vonMises,
      displacement: displacementMagnitude(solved.success.displacement),
      plasticStrain: solved.success.nonlinear?.plasticStrain ?? null,
      factor: made.factor,
      nodes: quality.nodes,
      elements: quality.elements,
    })
  }

  const finish = async (
    meshes: readonly [Made, Made],
    plan: Plan,
  ): Promise<Result.Result<MeshStudy, LoadpathError>> => {
    const medium = await solveAt(0, meshes[0])
    if (Result.isFailure(medium)) return Result.fail(medium.failure)
    const coarse = await solveAt(1, meshes[1])
    if (Result.isFailure(coarse)) return Result.fail(coarse.failure)
    return Result.succeed(
      studyOf(verdict.success, [medium.success, coarse.success], plan, input.region, ball, timings),
    )
  }

  const none = (plan: Plan, reason: string): Result.Result<MeshStudy, LoadpathError> =>
    Result.succeed(
      studyOf(
        verdict.success,
        [],
        { ...plan, reason: joined(plan.reason, reason) },
        input.region,
        ball,
        timings,
      ),
    )

  // The coarser triplet, unless a sizing rule would have to be clamped to make it.
  let plan = input.finer ? FINER : COARSER
  if (plan === COARSER) {
    const clamp =
      ball === null ? sizeFactorClamps(ready.geometry.index, basis, RATIO ** 2, 0)[0] : undefined
    let refusal = clamp === undefined ? null : clampWords(clamp)
    if (refusal === null) {
      const coarse = await meshBoth(plan)
      if (Result.isFailure(coarse)) return Result.fail(coarse.failure)
      if (coarse.success.kind === "tooLarge") return none(plan, coarse.success.message)
      const coarsest = coarse.success.meshes[1].meshed.mesh
      refusal =
        governing === null || radius === null
          ? null
          : unresolvedRound(coarsest, governing.at, radius, basis.globalSize)
      if (refusal === null) return finish(coarse.success.meshes, plan)
    }
    plan = {
      ...FINER,
      reason: `The coarser meshes would not be refined systematically (${refusal}), so two finer meshes were solved instead.`,
    }
  }

  // The finer triplet, within its caps: at most FINER_NODE_CAP times the verdict mesh.
  const capped = (elements: number) =>
    `A finer mesh study needs about ${formatCount(elements)} elements, more than ${FINER_NODE_CAP} times the verdict mesh's ${formatCount(fineElements)}, the most a mesh study solves. ${REGION_HINT}`
  if (ball === null) {
    const estimated = fineElements / plan.factors[1] ** 3
    if (estimated > FINER_NODE_CAP * fineElements) return none(plan, capped(estimated))
  }
  const finer = await meshBoth(plan)
  if (Result.isFailure(finer)) return Result.fail(finer.failure)
  if (finer.success.kind === "tooLarge")
    return none(plan, `${finer.success.message} ${REGION_HINT}`)
  const finest = finer.success.meshes[1].meshed.quality
  if (finest.nodes > FINER_NODE_CAP * summary.mesh.nodes) return none(plan, capped(finest.elements))
  return finish(finer.success.meshes, plan)
}

/** Why a coarse mesh no longer resolves the round at the weakest spot; null when it does. */
const unresolvedRound = (
  mesh: VolumeMesh,
  at: Vec3,
  radius: number,
  fallback: number,
): string | null => {
  const size = elementSizeAround(mesh, nearestNode(mesh, at), fallback)
  const round = (2 * Math.PI * radius) / size
  return round < FEATURE_ELEMENTS
    ? `the coarse mesh would have only ${formatNumber(round, 2)} elements round the ${formatNumber(radius, 3)} mm radius at the weakest spot, fewer than ${FEATURE_ELEMENTS}`
    : null
}

/** The three meshes' numbers as a study: quantities, excluded regions and the meshes, finest first. */
const studyOf = (
  verdict: VerdictRun,
  extra: readonly StudyMesh[],
  plan: Plan,
  region: MeshStudyRegion,
  ball: { readonly center: Vec3; readonly radius: number } | null,
  timings: MeshStudy["timings"],
): MeshStudy => {
  const { summary, solution, ready } = verdict
  const names: MeshStudyQuantityName[] = [
    "vonMises",
    ...(summary.limits.yield === null ? [] : (["safetyFactor"] as const)),
    ...(region === "part" ? (["displacement"] as const) : []),
    // A yielded run's verdict reads its plastic strain: the study measures that too (PRD H10).
    ...((summary.nonlinear?.plasticStrain?.peak ?? null) === null
      ? []
      : (["plasticStrain"] as const)),
  ]
  const [first, second] = extra
  if (first === undefined || second === undefined) {
    const reason = plan.reason ?? "No mesh study could be made."
    return {
      region,
      direction: plan.direction,
      meshes: [],
      quantities: names.map((q) => unavailableQuantity(q, reason)),
      excluded: [],
      reason,
      timings,
    }
  }
  const fine: StudyMesh = {
    mesh: solution.solved.mesh,
    vonMises: solution.solved.result.vonMises,
    displacement: solution.displacementMagnitude,
    plasticStrain: solution.plasticStrain,
    factor: 1,
    nodes: summary.mesh.nodes,
    elements: summary.mesh.elements,
  }
  const [lo, hi] = first.factor < second.factor ? [first, second] : [second, first]
  // Finest first: the two extra meshes are both coarser or both finer than the verdict mesh.
  const meshes: readonly [StudyMesh, StudyMesh, StudyMesh] =
    hi.factor < fine.factor ? [lo, hi, fine] : [fine, lo, hi]
  const coarsest = meshes[2]
  // The verdict mesh's excluded regions, as places: applied to every mesh, never found again.
  const zones = exclusionZones(
    fine.mesh,
    solution.assessments,
    featureAnchors(fine.mesh, ready.geometry, boundaryFaces(ready.study)),
  )
  const masks = meshes.map((m) => maskOutside(m.mesh, zones))
  const governing = summary.peaks.governing
  const measuringBall = (at: Vec3) => ({
    center: at,
    radius:
      MEASURING_SIZES *
      elementSizeAround(coarsest.mesh, nearestNode(coarsest.mesh, at), summary.mesh.size),
  })
  const stressBall = governing === null ? null : measuringBall(governing.at)
  const h = (b: { readonly center: Vec3; readonly radius: number } | null): Three => [
    effectiveSize(meshes[0].mesh, b),
    effectiveSize(meshes[1].mesh, b),
    effectiveSize(meshes[2].mesh, b),
  ]
  const three = (read: (m: StudyMesh, i: number) => number | null): Three | null => {
    const [a, b, c] = [read(meshes[0], 0), read(meshes[1], 1), read(meshes[2], 2)]
    return a === null || b === null || c === null ? null : [a, b, c]
  }
  const peaks = three((m, i) => surfaceMax(m.mesh, m.vonMises, masks[i]))
  const vonMises: MeshStudyQuantity =
    peaks === null || stressBall === null || !(peaks[0] > 0)
      ? unavailableQuantity("vonMises", "these results have no trusted peak stress.")
      : meshStudyOf({ quantity: "vonMises", values: peaks, h: h(stressBall) })
  const displacements = three((m) => surfaceMax(m.mesh, m.displacement))
  const plasticPeak = summary.nonlinear?.plasticStrain?.peak ?? null
  const plastic = three((m, i) =>
    m.plasticStrain === null ? null : surfaceMax(m.mesh, m.plasticStrain, masks[i]),
  )
  const plasticStrain: MeshStudyQuantity =
    plastic === null || plasticPeak === null || !(plastic[0] > 0)
      ? unavailableQuantity("plasticStrain", "these results have no trusted plastic strain.")
      : meshStudyOf({
          quantity: "plasticStrain",
          values: plastic,
          h: h(measuringBall(plasticPeak.at)),
        })
  const quantities: MeshStudyQuantity[] = names.map((name) =>
    name === "vonMises"
      ? vonMises
      : name === "plasticStrain"
        ? plasticStrain
        : name === "safetyFactor"
          ? safetyFactorStudyOf(vonMises, summary.limits.yield ?? 1)
          : displacements === null || !(displacements[0] > 0)
            ? unavailableQuantity("displacement", "the part does not move.")
            : meshStudyOf({ quantity: "displacement", values: displacements, h: h(null) }),
  )
  return {
    region,
    direction: plan.direction,
    meshes: meshes.map((m): MeshStudyMesh => ({
      h: effectiveSize(m.mesh, stressBall ?? ball),
      nodes: m.nodes,
      elements: m.elements,
      factor: m.factor,
    })),
    quantities,
    // A region study scales only its ball, so the meshes elsewhere are not refined systematically.
    excluded:
      region === "part" ? excludedRegions(summary, solution, zones, meshes, measuringBall, h) : [],
    reason: plan.reason,
    timings,
  }
}

/**
 * Each excluded region's own peak on the three meshes: a singularity keeps growing; one that
 * settles is flagged, since the classification may have been cautious. Never un-excluded here.
 */
const excludedRegions = (
  summary: StaticSummary,
  solution: Solution,
  zones: readonly ExclusionZone[],
  meshes: readonly [StudyMesh, StudyMesh, StudyMesh],
  measuringBall: (at: Vec3) => { readonly center: Vec3; readonly radius: number },
  h: (b: { readonly center: Vec3; readonly radius: number } | null) => Three,
): MeshStudy["excluded"] => {
  const singular = distinctSingular(solution.assessments)
  return singular.flatMap((a, i) => {
    const zone = zones.find((z) => z.assessment === a)
    if (zone === undefined) return []
    const peak = (m: StudyMesh) => surfaceMax(m.mesh, m.vonMises, insideZone(m.mesh, zone)) ?? 0
    const [p1, p2, p3] = [peak(meshes[0]), peak(meshes[1]), peak(meshes[2])]
    if (!(p1 > 0 && p2 > 0 && p3 > 0)) return []
    const three: Three = [p1, p2, p3]
    const name = summary.singularities[i]?.region ?? "an excluded region"
    const q = meshStudyOf({ quantity: "vonMises", values: three, h: h(measuringBall(a.spot.at)) })
    const settles = q.status === "band" || q.status === "independent"
    return [
      {
        region: name,
        values: three,
        status: q.status,
        message: settles
          ? `The peak at ${name} was excluded as a singularity, but it settles across three meshes (${meshValuesText("vonMises", three)}): the exclusion may be cautious.`
          : `At ${name}, excluded as a singularity: ${q.message.charAt(0).toLowerCase()}${q.message.slice(1)}`,
      },
    ]
  })
}
