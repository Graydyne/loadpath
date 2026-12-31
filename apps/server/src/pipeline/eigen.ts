import { join } from "node:path"
import type { LoadpathError, ResultSummary, Vec3 } from "@loadpath/contracts"
import type { VolumeMesh } from "@loadpath/mesher-gmsh"
import { ccxVersion } from "@loadpath/solver-calculix"
import { modePairs } from "@loadpath/study"
import { Result } from "effect"
import { nodeAt, regionAt } from "./regions.ts"
import { type MeshPlan, type ReadyStudy, meshPlan, solveRequest } from "./request.ts"
import { type AnalysisInput, type Meshed, fromAdapter, meshOn, run, runOf } from "./run.ts"
import type { MappedRequest } from "./request.ts"
import { comparePlaces } from "./settled.ts"

/*
 * What the frequency and buckling pipelines share: one mesh, the study mapped onto it, and a
 * mode shape put into words. Neither re-solves for singularities: a mode shape or a buckling
 * factor is a property of the whole part, not of a corner's stress (docs/RESULTS-METHOD.md).
 */

export const UNITS = { length: "mm", force: "N", stress: "MPa" } as const

export type Check = ResultSummary["quality"]["checks"][number]

/** The meshed, mapped study an eigenvalue step runs on. */
interface Prepared {
  readonly plan: MeshPlan
  readonly meshed: Meshed
  readonly mapped: MappedRequest
  readonly ccx: Parameters<typeof runOf>[1]
  readonly mesh: { readonly nodes: number; readonly elements: number; readonly size: number }
}

/** Mesh the part once and map the study's supports and loads onto it. */
export const prepare = async (
  input: AnalysisInput,
): Promise<Result.Result<Prepared, LoadpathError>> => {
  const plan = meshPlan(input.ready)
  const ccx = await run(ccxVersion, input)
  if (Result.isFailure(ccx)) return Result.fail(fromAdapter(ccx.failure))
  const dir = join(input.workDir, "pass1")
  const meshed = await meshOn(input, plan, dir, ["meshing", 0])
  if (Result.isFailure(meshed)) return Result.fail(meshed.failure)
  const mapped = solveRequest(input.ready, meshed.success.mesh, dir, meshed.success.patches)
  if (Result.isFailure(mapped)) return Result.fail(mapped.failure)
  const { quality } = meshed.success
  return Result.succeed({
    plan,
    meshed: meshed.success,
    mapped: mapped.success,
    ccx: ccx.success,
    mesh: { nodes: quality.nodes, elements: quality.elements, size: plan.globalSize },
  })
}

const AXES = ["X", "Y", "Z"] as const

/** A mode moves along one axis when that axis carries this share of its squared motion (0.8²). */
const ALONG_AXIS = 0.64

/** An axis with no more than this share of the squared motion is still. */
const STILL_AXIS = 0.1

/** Places whose motion is this close to the largest (relative, squared) tie: the first is named. */
const SAME_MOTION = 0.002

const total = (v: Vec3): number => v[0] + v[1] + v[2]

/**
 * Where a mode moves most, and how, in words: "the end face at +X, moving along Z". `shapes` is the
 * mode's own shape and those of every mode at the same root (`shapesAtRoot`): the solver may mix
 * such modes any way, so only what they share is described, which no mix changes.
 */
export const shapeWords = (
  ready: ReadyStudy,
  mesh: VolumeMesh,
  shapes: readonly Float64Array[],
  tolerance: number,
): { readonly peak: { readonly at: Vec3; readonly region: string }; readonly motion: string } => {
  /** The squared motion along each axis, summed over the shapes. */
  const moved = (node: number): Vec3 => {
    const along = (k: number) => shapes.reduce((sum, s) => sum + (s[3 * node + k] ?? 0) ** 2, 0)
    return [along(0), along(1), along(2)]
  }
  const count = mesh.nodes.length / 3
  const motions = Float64Array.from({ length: count }, (_, n) => total(moved(n)))
  const largest = motions.reduce((m, v) => Math.max(m, v), 0)
  let node = motions.indexOf(largest)
  for (let n = 0; n < count; n++)
    if (
      (motions[n] ?? 0) >= (1 - SAME_MOTION) * largest &&
      comparePlaces(nodeAt(mesh, n), nodeAt(mesh, node)) < 0
    )
      node = n
  const at = nodeAt(mesh, node)
  const region = regionAt(ready.geometry, mesh, at, tolerance).name
  const shares = moved(node).map((v) => v / Math.max(total(moved(node)), 1e-300))
  const main = AXES[shares.findIndex((s) => s >= ALONG_AXIS)]
  const still = AXES[shares.findIndex((s) => s <= STILL_AXIS)]
  const how =
    main !== undefined
      ? `moving along ${main}`
      : shapes.length > 1 && still !== undefined
        ? `moving in any direction across ${still}`
        : "moving across the axes"
  return { peak: { at, region }, motion: `${region}, ${how}` }
}

/** For each mode, the shapes at its root: its own, and those of the modes paired with it. */
export const shapesAtRoot = (
  roots: readonly number[],
  shapes: readonly Float64Array[],
): readonly (readonly Float64Array[])[] => {
  const pairs = modePairs(roots)
  return shapes.map((own, i) => {
    const other = shapes[(pairs[i] ?? 0) - 1]
    return other === undefined ? [own] : [own, other]
  })
}
