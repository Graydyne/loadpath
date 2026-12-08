import { join } from "node:path"
import type { LoadpathError, ResultSummary, Vec3 } from "@loadpath/contracts"
import type { VolumeMesh } from "@loadpath/mesher-gmsh"
import { ccxVersion } from "@loadpath/solver-calculix"
import { Result } from "effect"
import { regionAt } from "./regions.ts"
import { type MeshPlan, type ReadyStudy, meshPlan, solveRequest } from "./request.ts"
import { type AnalysisInput, type Meshed, fromAdapter, meshOn, run, runOf } from "./run.ts"
import type { MappedRequest } from "./request.ts"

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

/** A mode moves mostly along one axis when that axis carries this share of its largest motion. */
const ALONG_AXIS = 0.8

/**
 * Where a mode shape moves most, and how, in words: "the end face at +X, moving along Z". The
 * shape is scaled to a largest displacement of 1, so the place is the node that reaches it.
 */
export const shapeWords = (
  ready: ReadyStudy,
  mesh: VolumeMesh,
  shape: Float64Array,
  tolerance: number,
): { readonly peak: { readonly at: Vec3; readonly region: string }; readonly motion: string } => {
  let node = 0
  let largest = -1
  for (let n = 0; 3 * n < shape.length; n++) {
    const m = Math.hypot(shape[3 * n] ?? 0, shape[3 * n + 1] ?? 0, shape[3 * n + 2] ?? 0)
    if (m > largest) {
      largest = m
      node = n
    }
  }
  const at: Vec3 = [
    mesh.nodes[3 * node] ?? 0,
    mesh.nodes[3 * node + 1] ?? 0,
    mesh.nodes[3 * node + 2] ?? 0,
  ]
  const moved: Vec3 = [shape[3 * node] ?? 0, shape[3 * node + 1] ?? 0, shape[3 * node + 2] ?? 0]
  const region = regionAt(ready.geometry, mesh, at, tolerance).name
  const axis = moved.findIndex((c) => Math.abs(c) >= ALONG_AXIS * Math.max(largest, 1e-300))
  const how = axis < 0 ? "moving across the axes" : `moving along ${AXES[axis]}`
  return { peak: { at, region }, motion: `${region}, ${how}` }
}
