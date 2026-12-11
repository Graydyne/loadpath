import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import {
  type AnalysisOf,
  type LoadpathError,
  type PreviousRun,
  type RUN_STAGES,
  type RunInfo,
  type SolveIncrement,
  type BucklingSummary,
  type FatigueSummary,
  type ModalSummary,
  type StaticSummary,
  type ThermalStressSummary,
  type ThermalSummary,
  type TransientThermalSummary,
  type Version,
  loadpathError,
  nonlinearOf,
  runInfo,
} from "@loadpath/contracts"
import {
  type MeshQuality,
  type MesherError,
  type MesherVersions,
  type PatchRegion,
  type Refinement,
  type VolumeMesh,
  mesh as meshStep,
} from "@loadpath/mesher-gmsh"
import {
  type IncrementProgress,
  type LinearSolver,
  type SolveResult,
  type SolveTemperature,
  type SolverError,
  ccxVersion,
  solveLinearStatic,
} from "@loadpath/solver-calculix"
import { NOT_HELD_HEADLINE } from "@loadpath/study"
import type { ToolServices } from "@loadpath/tools"
import { Effect, type Layer, Result } from "effect"
import { type ContactOutcome, judgeContact, placesOf } from "./contact-checks.ts"
import { type Extremes, resultExtremes, spanOver, surfaceNodes } from "./extremes.ts"
import { type Skin, buildSkin, displacementMagnitude } from "./fields.ts"
import { type MeshPlan, type ReadyStudy, boundaryFaces, meshPlan, solveRequest } from "./request.ts"
import { exclusionDistances } from "./exclusion.ts"
import { nearestNode } from "./regions.ts"
import {
  type CheckPlan,
  type HotSpot,
  type SpotAssessment,
  RESOLVE_NODE_FACTOR,
  assessSpots,
  elementSizeAround,
  featureAnchors,
  findHotSpots,
  nodeDensity,
  planCheck,
  trustedMask,
  trustedPeakSpots,
  withoutWeakest,
} from "./singularity.ts"
import { type MeshCache, meshCacheKey, meshingError } from "./mesh-preview.ts"
import { materialOfElement, weakestMaterial } from "./body-materials.ts"
import { type BodyFields, stressOf } from "./body-stress.ts"
import { elementVonMises, errorEstimate } from "./stress-recovery.ts"
import { type PeakBefore, type Solved, buildSummary, judgedBy, refusedSummary } from "./summary.ts"
import { LOADPATH_VERSION } from "../version.ts"
import type { HeatSolution } from "./heat-core.ts"
import { preloadTotal } from "./connectors/preload.ts"
import {
  type IncrementCheckRun,
  MAX_INCREMENT,
  largestRotation,
  peaksOf,
  ROTATION_LIMIT,
} from "./nonlinear.ts"

/*
 * The static results pipeline: mesh → solve → hot spots → refined mesh (within a node budget) →
 * solve → quality → summary. `runStatic` is PIPELINES.static (kinds.ts); `runAnalysis` there is
 * the only entry point, and it never returns numbers without their quality block.
 */

export type RunStage = (typeof RUN_STAGES)[number]

export interface AnalysisInput {
  readonly ready: ReadyStudy
  /** Absolute path of the study's STEP file. */
  readonly stepPath: string
  /** Scratch directory for this run (created if missing). */
  readonly workDir: string
  /** The stage and how far into it, 0 to 1: a fraction of that stage, never of the whole run. */
  readonly onProgress: (stage: RunStage, withinStage: number, increment?: SolveIncrement) => void
  /** Aborted by study.cancel: interrupts the mesher and solver, which kill their child processes. */
  readonly signal: AbortSignal
  /** The native tools and the process spawner the mesher and solver run with. */
  readonly tools: Layer.Layer<ToolServices>
  /** The last run kept with the study, to say what changed if the toolchain did; null: none. */
  readonly previous: PreviousRun | null
  /** The mesh mesh.generate kept: a pass meshing the same setup takes it instead of meshing. */
  readonly meshes: MeshCache
}

/**
 * What a published run keeps of its solved model: what its reads (probe, render, list, export,
 * report) use, and all that is kept beside the study (kept-run.ts). The solve's other outputs
 * (integration-point stresses, nodal reactions, the log) end with the run.
 */
interface SolvedModel {
  readonly mesh: VolumeMesh
  /** The run's global element size, mm. */
  readonly globalSize: number
  readonly result: Pick<SolveResult, "displacement" | "vonMises" | "principal">
}

/**
 * What made the verdict's mesh: its size field (global size and refinements, the singularity
 * check's included) and the curvature floor it was meshed with. A mesh study (mesh-study.ts)
 * multiplies this field to make its other meshes. Null for a run kept before it was recorded.
 */
export interface MeshBasis {
  readonly globalSize: number
  readonly refinements: readonly Refinement[]
  readonly curvatureFloor: number
}

/** Everything a solved study offers besides its summary: fields for display, probes and renders. */
export interface Solution {
  readonly solved: SolvedModel
  readonly basis: MeshBasis | null
  readonly assessments: readonly SpotAssessment[]
  /** 1 per node outside every singular region. */
  readonly trusted: Uint8Array
  readonly displacementMagnitude: Float64Array
  /** yield / von Mises per node (capped), or null when the material has no yield strength. */
  readonly safetyFactor: Float64Array | null
  /** Element (unaveraged) von Mises per node: the largest of the elements' own stresses there. */
  readonly vonMisesElement: Float64Array
  /** The Zienkiewicz–Zhu error indicator per node (stress-recovery.ts). */
  readonly error: Float64Array
  /** Equivalent plastic strain per node at the end of the run; null without plasticity. */
  readonly plasticStrain: Float64Array | null
  /** Each body's own stress on a part of two or more materials (body-stress.ts); null otherwise. */
  readonly bodyStress: BodyFields | null
  /** The outer surface the fields are drawn on. */
  readonly skin: Skin
  /** The one source of every peak, minimum and legend range (see extremes.ts). */
  readonly extremes: Extremes
  /** A fatigue run's own fields per node; null for a static run or one that requires no life. */
  readonly fatigue: FatigueFields | null
}

/** A fatigue run's fields per node. */
interface FatigueFields {
  /** Miner's sum of the required duty on the surface (0 inside, capped at DAMAGE_CAP). */
  readonly damage: Float64Array
}

/**
 * A finished run: its summary, and the stress solution behind it when there is one. A frequency
 * or buckling run's numbers are all in its summary (modes, factors); it has no stress fields.
 */
export type Analysis =
  | {
      /** The study as solved, with the geometry and material the run used. */
      readonly ready: ReadyStudy
      readonly summary: StaticSummary | FatigueSummary
      /** Null when the summary is refused before any numbers exist (e.g. rigid-body motion). */
      readonly solution: Solution | null
      readonly heat?: null
    }
  | {
      readonly ready: ReadyStudy
      readonly summary: ModalSummary | BucklingSummary
      readonly solution: null
      readonly heat?: null
    }
  | {
      readonly ready: ReadyStudy
      readonly summary: ThermalSummary | TransientThermalSummary
      readonly solution: null
      /** The temperatures and heat flux; null when the run was refused. */
      readonly heat: HeatSolution | null
    }
  | {
      readonly ready: ReadyStudy
      readonly summary: ThermalStressSummary
      readonly solution: Solution | null
      /** The heat solve's field; null for a uniform temperature or a refused run. */
      readonly heat: HeatSolution | null
    }

/** A solution's own fields, from which its skin and extremes follow. */
export type SolutionFields = Omit<Solution, "skin" | "extremes" | "fatigue"> & {
  readonly fatigue?: FatigueFields | null
}

/** The solution with its skin and extremes, worked out the one way a run and a reopen share. */
export const solutionOf = (fields: SolutionFields): Solution => {
  const { solved } = fields
  const skin = buildSkin(solved.mesh, fields.bodyStress !== null)
  const extremes = resultExtremes({
    mesh: solved.mesh,
    surface: skin.nodes,
    trusted: fields.trusted,
    vonMises: solved.result.vonMises,
    displacementMagnitude: fields.displacementMagnitude,
    safetyFactor: fields.safetyFactor,
    principal: solved.result.principal,
    vonMisesElement: fields.vonMisesElement,
    error: fields.error,
    plasticStrain: fields.plasticStrain,
  })
  return { ...fields, fatigue: fields.fatigue ?? null, skin, extremes }
}

export const fromAdapter = (e: MesherError | SolverError): LoadpathError =>
  loadpathError(e.code, e.message, e.fix, e.details === undefined ? undefined : { log: e.details })

export const run = async <A, E extends MesherError | SolverError>(
  effect: Effect.Effect<A, E, ToolServices>,
  input: AnalysisInput,
): Promise<Result.Result<A, E>> =>
  Effect.runPromise(Effect.result(effect).pipe(Effect.provide(input.tools)), {
    signal: input.signal,
  })

type Step<A> = Result.Result<A, LoadpathError> | { readonly refused: StaticSummary }

export interface Meshed {
  readonly mesh: VolumeMesh
  readonly quality: MeshQuality
  readonly versions: MesherVersions
  /** Each patch's region of the mesh, by its key (see request.ts). */
  readonly patches: Readonly<Record<string, PatchRegion>>
  /** The curvature floor Gmsh meshed it with (a fraction of the local size). */
  readonly curvatureFloor: number
}

/** The run's `run` block: the tools that made this mesh and solve, against the last run's. */
export const runOf = (
  input: AnalysisInput,
  ccx: Version | null,
  meshed: Meshed,
  linearSolver: LinearSolver | null,
  meshSize: number,
): RunInfo =>
  runInfo(
    {
      loadpath: LOADPATH_VERSION,
      ccx,
      linearSolver,
      gmsh: meshed.versions.gmsh,
      occ: meshed.versions.occ,
      elementType: "C3D10",
      meshSize,
    },
    input.previous,
  )

export const meshOn = async (
  input: AnalysisInput,
  plan: MeshPlan,
  dir: string,
  progress: [RunStage, number],
): Promise<Result.Result<Meshed, LoadpathError>> => {
  await mkdir(dir, { recursive: true })
  input.onProgress(...progress)
  const units = input.ready.geometry.index.source.readAs
  const kept = input.meshes.get(meshCacheKey(input.stepPath, units, plan))
  if (kept !== undefined) return Result.succeed(kept)
  const meshed = await run(
    meshStep({
      stepPath: input.stepPath,
      units,
      workDir: dir,
      globalSize: plan.globalSize,
      refinements: plan.refinements,
      patches: plan.patches,
      order: 2,
      part: input.ready.geometry.index,
    }),
    input,
  )
  return Result.mapError(meshed, (e) => meshingError(e, input.ready.geometry))
}

/**
 * The share of the service load a solve that gave up had applied: its step time in the loaded
 * step, all of it when it stopped while unloading, none when it stopped while tightening.
 */
const reachedShare = (error: SolverError, unloads: boolean): number => {
  const stopped = error.stopped
  if (stopped === undefined) return 0
  const loaded = stopped.steps - (unloads ? 1 : 0)
  if (stopped.step < loaded) return 0
  if (stopped.step > loaded) return 1
  return Math.min(1, Math.max(0, stopped.stepTime))
}

/** The contact slope multiplier of the one stiffened re-solve (spec 05 §7). */
const STIFFENED_PENALTY = 10

/** How a contact pass was solved: its judgement, and the penalty scale it took to get there. */
interface ContactPass {
  readonly coarser: ContactOutcome | null
  readonly penaltyScale: number
}

/**
 * Where a static solve's temperatures come from when a heat solve gives them (thermal stress):
 * called for every mesh the static pipeline solves on, the singularity check's refined one
 * included, so each stress solve has temperatures solved on its own mesh, node for node.
 */
export type TemperatureSource = (
  mesh: VolumeMesh,
  meshed: Meshed,
  dir: string,
) => Promise<Result.Result<SolveTemperature, LoadpathError>>

const solveMeshed = async (
  input: AnalysisInput,
  ccx: Version | null,
  analysis: AnalysisOf<"static">,
  plan: MeshPlan,
  meshed: Meshed,
  dir: string,
  progress: [RunStage, number],
  pass: ContactPass = { coarser: null, penaltyScale: 1 },
  maxIncrement = MAX_INCREMENT,
  temperatures?: TemperatureSource,
): Promise<Step<Solved>> => {
  const unheated = solveRequest(input.ready, meshed.mesh, dir, meshed.patches, maxIncrement)
  if (Result.isFailure(unheated)) return Result.fail(unheated.failure)
  const temperature =
    temperatures === undefined ? null : await temperatures(unheated.success.mesh, meshed, dir)
  if (temperature !== null && Result.isFailure(temperature)) return Result.fail(temperature.failure)
  const mapped = Result.succeed(
    temperature === null
      ? unheated.success
      : {
          ...unheated.success,
          request: { ...unheated.success.request, temperature: temperature.success },
        },
  )
  if (Result.isFailure(mapped)) return Result.fail(mapped.failure)
  input.onProgress(...progress)
  const [stage, from] = progress
  // A solve moves through its steps (a contact solve through its increments): the share of the
  // stage after `from`. A first step tightens the preloaded bolts, else presses a point contact.
  const first = preloadTotal(mapped.success.request.connectors) > 0 ? "tightening" : "pressing"
  // A last step that takes the load off (nonlinear static's unload step) is named too.
  const unloads = mapped.success.request.nonlinear?.unload === true
  const onIncrement = (p: IncrementProgress) =>
    input.onProgress(
      stage,
      from + (1 - from) * ((p.step - 1 + (p.stepTime ?? 0)) / p.steps) * 0.9,
      {
        step: p.step,
        steps: p.steps,
        ...(p.steps - (unloads ? 1 : 0) > 1 ? { first } : {}),
        ...(unloads ? { last: "unloading" as const } : {}),
        ...(p.increment === null || p.increment < 1 ? {} : { increment: p.increment }),
        ...(p.stepTime === null ? {} : { load: p.stepTime }),
      },
    )
  const solveWith = (penaltyScale: number) =>
    run(solveLinearStatic({ ...mapped.success.request, penaltyScale, onIncrement }), input)
  let penaltyScale = pass.penaltyScale
  let solved = await solveWith(penaltyScale)
  let contact: ContactOutcome | null = null
  const judge = (result: SolveResult): ContactOutcome | null =>
    result.contact === null
      ? null
      : judgeContact({
          places: placesOf(input.ready.geometry, mapped.success.mesh, plan.globalSize),
          contacts: mapped.success.contacts,
          output: result.contact,
          nodalLoads: result.nodalLoads,
          preloads: preloadTotal(mapped.success.request.connectors),
          penaltyRaised: penaltyScale > 1,
          coarser: pass.coarser,
        })
  if (Result.isSuccess(solved)) {
    contact = judge(solved.success)
    // Too much overlap: once, the contact ten times stiffer (spec 05 §7), recorded in the summary.
    if (contact?.stiffen === true) {
      penaltyScale = STIFFENED_PENALTY
      solved = await solveWith(penaltyScale)
      if (Result.isSuccess(solved)) contact = judge(solved.success)
    }
  }
  if (Result.isFailure(solved)) {
    const error = solved.failure
    if (error.code === "LoadNotReached") {
      const nonlinear = nonlinearOf(input.ready.study.analysis)
      const reached = reachedShare(error, unloads)
      const share = `${Math.round(reached * 100)}%`
      return {
        refused: {
          ...refusedSummary(
            "No result: the part could not carry the whole load.",
            `The solve stopped at ${share} of the load: past it the part gives way plastically or turns too far for the solve to follow.`,
            [error.fix],
            [{ id: "increments", status: "fail", message: `${error.message} ${error.fix}` }],
            runOf(input, ccx, meshed, mapped.success.request.solver ?? null, plan.globalSize),
            [0, 0, 0],
            {
              nodes: meshed.quality.nodes,
              elements: meshed.quality.elements,
              size: plan.globalSize,
            },
            judgedBy(analysis.criteria, weakestMaterial(input.ready).properties),
          ),
          ...(nonlinear === null
            ? {}
            : {
                nonlinear: {
                  plasticity: nonlinear.plasticity,
                  largeDeformation: nonlinear.largeDeformation,
                  reached,
                  plasticStrain: null,
                  unloaded: null,
                  incrementCheck: null,
                },
              }),
        },
      }
    }
    if (error.code === "ContactNotConverged") {
      return {
        refused: refusedSummary(
          "No result: the contact solve did not converge.",
          error.message,
          [error.fix],
          [{ id: "contact", status: "fail", message: `${error.message} ${error.fix}` }],
          runOf(input, ccx, meshed, mapped.success.request.solver ?? null, plan.globalSize),
          [0, 0, 0],
          {
            nodes: meshed.quality.nodes,
            elements: meshed.quality.elements,
            size: plan.globalSize,
          },
          judgedBy(analysis.criteria, weakestMaterial(input.ready).properties),
        ),
      }
    }
    if (error.code === "RigidBodyMotion") {
      return {
        refused: refusedSummary(
          NOT_HELD_HEADLINE,
          error.message,
          [error.fix],
          [{ id: "rigidBody", status: "fail", message: `${error.message} ${error.fix}` }],
          // Refused before CalculiX ran: no linear solver was used.
          runOf(input, ccx, meshed, null, plan.globalSize),
          [0, 0, 0],
          {
            nodes: meshed.quality.nodes,
            elements: meshed.quality.elements,
            size: plan.globalSize,
          },
          judgedBy(analysis.criteria, weakestMaterial(input.ready).properties),
        ),
      }
    }
    return Result.fail(fromAdapter(error))
  }
  return Result.succeed({
    mesh: mapped.success.mesh,
    quality: meshed.quality,
    globalSize: plan.globalSize,
    result: solved.success,
    reactionOwners: mapped.success.reactionOwners,
    ties: mapped.success.ties,
    free: mapped.success.free,
    contact,
    penaltyScale,
    connectors: mapped.success.connectors,
    contactPairs: mapped.success.contacts,
    materials: mapped.success.materials,
    run: runOf(input, ccx, meshed, solved.success.solver, plan.globalSize),
    curvatureFloor: meshed.curvatureFloor,
  })
}

/**
 * Mesh for the singularity check within the re-solve's node budget: the estimate in `planCheck`
 * picks the spots, and if the real mesh still comes out too large the weakest spot is dropped
 * and the part re-meshed. Null mesh when no spot fits.
 */
const meshCheck = async (
  input: AnalysisInput,
  plan: MeshPlan,
  initial: CheckPlan,
  firstNodes: number,
  dir: string,
): Promise<Result.Result<{ check: CheckPlan; meshed: Meshed | null }, LoadpathError>> => {
  let check = initial
  while (check.checked.length > 0) {
    const meshed = await meshOn(input, check.plan, dir, ["checking-singularities", 0.1])
    if (Result.isFailure(meshed)) return Result.fail(meshed.failure)
    if (meshed.success.quality.nodes <= RESOLVE_NODE_FACTOR * firstNodes)
      return Result.succeed({ check, meshed: meshed.success })
    check = withoutWeakest(plan, check)
  }
  return Result.succeed({ check, meshed: null })
}

const basisOf = (plan: MeshPlan, curvatureFloor: number): MeshBasis => ({
  globalSize: plan.globalSize,
  refinements: plan.refinements,
  curvatureFloor,
})

/**
 * The refined mesh counts as finer at the first trusted peak when its elements there are at most
 * this share of the first mesh's: the check halves them, and Gmsh's sizes scatter by about 20%.
 */
const REFINED_SHARE = 0.8

/**
 * The field hot spots are found and compared in: von Mises, or with plasticity the equivalent
 * plastic strain once the part yields (a yielding part's stress is capped by its curve, so its
 * stress peak no longer marks where it is worst; plastic strain at a singular edge grows with the
 * mesh as stress does, and is excluded the same way).
 */
const hotField = (solved: Solved): Float64Array => {
  const peeq = solved.result.nonlinear?.plasticStrain ?? null
  return peeq !== null && peeq.some((v) => v > PLASTIC_ROUND_OFF) ? peeq : solved.result.vonMises
}

/** A plastic strain below this is round-off, not yield. */
const PLASTIC_ROUND_OFF = 1e-6

/** The increment-size check: the final model solved again with the largest increment halved. */
const incrementCheck = async (
  input: AnalysisInput,
  ccx: Version | null,
  analysis: AnalysisOf<"static">,
  final: { plan: MeshPlan; meshed: Meshed; solved: Solved },
  trusted: Uint8Array,
  temperatures: TemperatureSource | undefined,
): Promise<IncrementCheckRun | null> => {
  const halved = MAX_INCREMENT / 2
  const second = await solveMeshed(
    input,
    ccx,
    analysis,
    final.plan,
    final.meshed,
    join(input.workDir, "pass3"),
    ["post", 0.1],
    { coarser: final.solved.contact, penaltyScale: final.solved.penaltyScale },
    halved,
    temperatures,
  )
  // A check that could not run leaves the answer unchecked, not refused: the summary says so.
  if ("refused" in second || Result.isFailure(second)) return null
  const before = peaksOf({ mesh: final.solved.mesh, result: final.solved.result }, trusted)
  const after = peaksOf({ mesh: second.success.mesh, result: second.success.result }, trusted)
  return {
    maxIncrement: { first: MAX_INCREMENT, second: halved },
    first: {
      plasticStrain: before.plasticStrain?.max.value ?? null,
      displacement: before.displacement,
    },
    second: {
      plasticStrain: after.plasticStrain?.max.value ?? null,
      displacement: after.displacement,
    },
  }
}

export const runStatic = async (
  input: AnalysisInput,
  analysis: AnalysisOf<"static">,
  temperatures?: TemperatureSource,
): Promise<Result.Result<Analysis, LoadpathError>> => {
  const plan = meshPlan(input.ready)
  const ccx = await run(ccxVersion, input)
  if (Result.isFailure(ccx)) return Result.fail(fromAdapter(ccx.failure))
  const firstDir = join(input.workDir, "pass1")
  const firstMeshed = await meshOn(input, plan, firstDir, ["meshing", 0])
  if (Result.isFailure(firstMeshed)) return Result.fail(firstMeshed.failure)
  const first = await solveMeshed(
    input,
    ccx.success,
    analysis,
    plan,
    firstMeshed.success,
    firstDir,
    ["solving", 0],
    undefined,
    MAX_INCREMENT,
    temperatures,
  )
  if ("refused" in first)
    return Result.succeed({ ready: input.ready, summary: first.refused, solution: null })
  if (Result.isFailure(first)) return Result.fail(first.failure)

  input.onProgress("checking-singularities", 0)
  const boundary = boundaryFaces(input.ready.study)
  const anchors = featureAnchors(first.success.mesh, input.ready.geometry, boundary)
  const exclusionOf = exclusionDistances(input.ready.geometry)
  const firstField = hotField(first.success)
  const hot = findHotSpots(
    first.success.mesh,
    firstField,
    plan.globalSize,
    anchors,
    input.ready.geometry,
    exclusionOf,
  )
  // Every place the verdict may be read is refined too, so the check compares that number.
  const peakSpots =
    hot.length === 0
      ? []
      : trustedPeakSpots(first.success.mesh, firstField, hot, anchors, exclusionOf, plan.globalSize)
  const spots = [...hot, ...peakSpots]
  let final = first.success
  let finalOf = { plan, meshed: firstMeshed.success, solved: first.success }
  let finalBasis: MeshBasis = basisOf(plan, first.success.curvatureFloor)
  let assessments: readonly SpotAssessment[] = []
  let unchecked: readonly HotSpot[] = []
  let peakBefore: PeakBefore | null = null
  let plasticBefore: PeakBefore | null = null
  let refinedAnchors = anchors
  if (spots.length > 0) {
    const firstNodes = first.success.quality.nodes
    const dir = join(input.workDir, "pass2")
    const planned = await meshCheck(
      input,
      plan,
      planCheck(
        plan,
        spots,
        { nodes: firstNodes, density: nodeDensity(first.success.mesh) },
        input.ready.geometry,
      ),
      firstNodes,
      dir,
    )
    if (Result.isFailure(planned)) return Result.fail(planned.failure)
    const { check, meshed } = planned.success
    // Only hot spots: a place the verdict is read that the budget left coarse is the convergence
    // check's to say ("not checked where it is read"), once, not once per ball.
    unchecked = check.unchecked.filter((s) => s.ball === undefined)
    if (meshed !== null) {
      const second = await solveMeshed(
        input,
        ccx.success,
        analysis,
        check.plan,
        meshed,
        dir,
        ["checking-singularities", 0.5],
        { coarser: first.success.contact, penaltyScale: first.success.penaltyScale },
        MAX_INCREMENT,
        temperatures,
      )
      if ("refused" in second)
        return Result.succeed({ ready: input.ready, summary: second.refused, solution: null })
      if (Result.isFailure(second)) return Result.fail(second.failure)
      refinedAnchors = featureAnchors(second.success.mesh, input.ready.geometry, boundary)
      // The same field on both meshes: plastic strain when the first mesh yielded.
      const secondField =
        firstField === first.success.result.vonMises
          ? second.success.result.vonMises
          : (second.success.result.nonlinear?.plasticStrain ?? second.success.result.vonMises)
      assessments = assessSpots(
        check.checked,
        { mesh: first.success.mesh, vonMises: firstField, anchors },
        { mesh: second.success.mesh, vonMises: secondField, anchors: refinedAnchors },
        exclusionOf,
      )
      final = second.success
      finalOf = { plan: check.plan, meshed, solved: second.success }
      finalBasis = basisOf(check.plan, meshed.curvatureFloor)
      // Found the same way as the final peak (trusted surface nodes, the same exclusion), so the
      // two compare; and whether the refined mesh is finer where that first peak was read.
      const mesh = first.success.mesh
      const firstTrusted = trustedMask(mesh, assessments, anchors)
      const beforeOf = (field: Float64Array): PeakBefore | null => {
        const before = spanOver(mesh, field, surfaceNodes(mesh), firstTrusted)?.max
        if (before === undefined) return null
        const firstSize = elementSizeAround(mesh, before.node, plan.globalSize)
        const refinedNode = nearestNode(second.success.mesh, before.at)
        const refinedSize = elementSizeAround(second.success.mesh, refinedNode, plan.globalSize)
        return {
          vonMises: before.value,
          at: before.at,
          refined: refinedSize <= REFINED_SHARE * firstSize,
        }
      }
      peakBefore = beforeOf(first.success.result.vonMises)
      const firstPlastic = first.success.result.nonlinear?.plasticStrain ?? null
      plasticBefore = firstPlastic === null ? null : beforeOf(firstPlastic)
    }
  }

  input.onProgress("post", 0)
  const trusted = trustedMask(final.mesh, assessments, refinedAnchors)
  const options = nonlinearOf(input.ready.study.analysis)
  // The answer must hold with half the largest increment (PRD H10): one more solve on the final
  // model, only for a nonlinear study.
  const increments =
    options === null
      ? null
      : await incrementCheck(input, ccx.success, analysis, finalOf, trusted, temperatures)
  // A linear run that turned past small-deflection theory's limit is flagged (PRD H10).
  const rotation = options === null ? largestRotation(final.mesh, final.result.displacement) : null
  input.onProgress("post", 0.5)
  const magnitude = displacementMagnitude(final.result.displacement)
  const stress = stressOf(final, trusted)
  const solution = solutionOf({
    solved: {
      mesh: final.mesh,
      globalSize: final.globalSize,
      result: {
        displacement: final.result.displacement,
        vonMises: stress.vonMises,
        principal: final.result.principal,
      },
    },
    basis: finalBasis,
    assessments,
    trusted,
    displacementMagnitude: magnitude,
    safetyFactor: stress.safetyFactor,
    bodyStress: stress.bodies,
    vonMisesElement: elementVonMises(final.mesh, final.result.integrationStress),
    error: errorEstimate(final.mesh, final.result.integrationStress, (e) => {
      const { E, nu } = materialOfElement(final.materials)(e).properties
      return { E, nu }
    }).indicator,
    plasticStrain: final.result.nonlinear?.plasticStrain ?? null,
  })
  const summary = buildSummary({
    ready: input.ready,
    criteria: analysis.criteria,
    solved: final,
    assessments,
    unchecked,
    extremes: solution.extremes,
    peakBefore,
    fields: { safetyFactor: stress.safetyFactor, trusted },
    bodyPeaks: stress.peaks,
    nonlinear:
      options === null
        ? null
        : {
            options,
            limit: analysis.criteria.maxPlasticStrain ?? null,
            increments,
            plasticBefore,
          },
    rotation: rotation === null || rotation.value <= ROTATION_LIMIT ? null : rotation,
  })
  return Result.succeed({ ready: input.ready, summary, solution })
}
