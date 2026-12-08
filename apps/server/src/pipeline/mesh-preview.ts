import { mkdir } from "node:fs/promises"
import {
  type FaceId,
  type LengthUnit,
  type LoadpathError,
  type MeshSummary,
  POOR_ELEMENT_QUALITY,
  loadpathError,
} from "@loadpath/contracts"
import { type MesherError, mesh as meshStep } from "@loadpath/mesher-gmsh"
import {
  type LoadedGeometry,
  type Study,
  itemLabel,
  meshFailureDetails,
  meshFailureSentence,
  meshSummary,
  targetFaces,
} from "@loadpath/study"
import type { ToolServices } from "@loadpath/tools"
import { Effect, type Layer, Result } from "effect"
import { type Skin, buildSkin, onSkin } from "./fields.ts"
import { type MeshPlan, meshPlan } from "./request.ts"

/*
 * The mesh on its own (mesh.generate): meshing the study as set up without solving, the mesh kept
 * so the next run of the same setup starts from it, its quality on the skin for the app and the
 * renderer, and meshing failures said with the faces they happened on.
 */

/** A part meshed by the helper: the mesh, its quality and the tools that made it. */
export type MeshedPart = Effect.Success<ReturnType<typeof meshStep>>

/**
 * The last mesh made on its own, by what it was made from (`meshCacheKey`). One is kept: a mesh
 * is large, and only the setup's latest one can be reused.
 */
export interface MeshCache {
  readonly get: (key: string) => MeshedPart | undefined
  readonly keep: (key: string, meshed: MeshedPart) => void
}

export const meshCache = (): MeshCache => {
  let kept: { readonly key: string; readonly meshed: MeshedPart } | null = null
  return {
    get: (key) => (kept !== null && kept.key === key ? kept.meshed : undefined),
    keep: (key, meshed) => {
      kept = { key, meshed }
    },
  }
}

/** Everything the mesher is given, so two equal keys mesh the same. */
export const meshCacheKey = (
  stepPath: string,
  units: LengthUnit | undefined,
  plan: MeshPlan,
): string => JSON.stringify({ stepPath, units, plan })

/**
 * A mesher error for people: a meshing failure says the faces it happened on in place words (or
 * the import report's likely culprits), and carries them in `details` for the app to highlight.
 */
export const meshingError = (error: MesherError, geometry: LoadedGeometry): LoadpathError => {
  const failure =
    error.code === "MeshingFailed"
      ? meshFailureDetails(geometry, error.faces ?? [], error.details)
      : null
  if (failure === null)
    return loadpathError(
      error.code,
      error.message,
      error.fix,
      error.details === undefined ? undefined : { log: error.details },
    )
  return loadpathError(error.code, meshFailureSentence(failure), error.fix, failure)
}

export interface MeshOnlyInput {
  readonly study: Study
  readonly geometry: LoadedGeometry
  readonly stepPath: string
  readonly workDir: string
  readonly onProgress: (withinStage: number) => void
  readonly signal: AbortSignal
  readonly tools: Layer.Layer<ToolServices>
  readonly cache: MeshCache
}

/** Mesh the study as set up (or take the kept mesh of the same setup), and keep it. */
export const meshOnly = async (
  input: MeshOnlyInput,
): Promise<Result.Result<{ meshed: MeshedPart; plan: MeshPlan }, LoadpathError>> => {
  const plan = meshPlan(input)
  const units = input.geometry.index.source.readAs
  const key = meshCacheKey(input.stepPath, units, plan)
  const kept = input.cache.get(key)
  if (kept !== undefined) return Result.succeed({ meshed: kept, plan })
  await mkdir(input.workDir, { recursive: true })
  input.onProgress(0)
  const meshed = await Effect.runPromise(
    Effect.result(
      meshStep({
        stepPath: input.stepPath,
        units,
        workDir: input.workDir,
        globalSize: plan.globalSize,
        refinements: plan.refinements,
        patches: plan.patches,
        order: 2,
        part: input.geometry.index,
      }),
    ).pipe(Effect.provide(input.tools)),
    { signal: input.signal },
  )
  if (Result.isFailure(meshed)) return Result.fail(meshingError(meshed.failure, input.geometry))
  input.cache.keep(key, meshed.success)
  return Result.succeed({ meshed: meshed.success, plan })
}

/** A mesh drawn on its own: its skin, each skin vertex's quality, and the worst vertex. */
export interface MeshPicture {
  readonly summary: MeshSummary
  readonly skin: Skin
  /** Per skin vertex, the lowest quality of the elements meeting there. */
  readonly quality: Float32Array
  readonly range: readonly [number, number]
  readonly worst: { readonly at: readonly [number, number, number]; readonly value: number }
}

const NODES_PER_ELEMENT = 10

/** The mesh's summary (with which fixtures and loads have poor elements) and its picture. */
export const meshPicture = (study: Study, meshed: MeshedPart, plan: MeshPlan): MeshPicture => {
  const { mesh, elementQuality } = meshed
  const elements = elementQuality.length
  const nodeQuality = new Float64Array(mesh.nodes.length / 3).fill(1)
  let poor = 0
  let sum = 0
  let min = 1
  for (let e = 0; e < elements; e++) {
    const q = elementQuality[e] ?? 1
    sum += q
    min = Math.min(min, q)
    if (q < POOR_ELEMENT_QUALITY) poor += 1
    for (let k = 0; k < NODES_PER_ELEMENT; k++) {
      const n = mesh.elements[NODES_PER_ELEMENT * e + k] ?? 0
      nodeQuality[n] = Math.min(nodeQuality[n] ?? 1, q)
    }
  }
  const poorOn = (faces: readonly FaceId[]): number => {
    const seen = new Set<number>()
    for (const face of faces)
      for (const [element] of mesh.faceElementFaces[face] ?? [])
        if ((elementQuality[element] ?? 1) < POOR_ELEMENT_QUALITY) seen.add(element)
    return seen.size
  }
  const poorUnder = study.items
    .filter(
      (i) => (i.kind === "support" || i.kind === "load") && !i.suppressed && i.target !== null,
    )
    .map((i) => ({
      label: itemLabel(i),
      poor: i.target === null ? 0 : poorOn(targetFaces(i.target)),
    }))
    .filter((u) => u.poor > 0)
  const skin = buildSkin(mesh)
  const quality = onSkin(skin, nodeQuality)
  let worstVertex = 0
  quality.forEach((q, i) => {
    if (q < (quality[worstVertex] ?? 1)) worstVertex = i
  })
  const coordinate = (k: number) => skin.positions[3 * worstVertex + k] ?? 0
  const at: [number, number, number] = [coordinate(0), coordinate(1), coordinate(2)]
  const lowest = quality[worstVertex] ?? 1
  return {
    summary: meshSummary({
      elements,
      nodes: meshed.quality.nodes,
      size: plan.globalSize,
      quality: { min, mean: elements === 0 ? 1 : sum / elements, poor },
      poorUnder,
    }),
    skin,
    quality,
    range: [Math.min(lowest, 1), 1],
    worst: { at, value: lowest },
  }
}
