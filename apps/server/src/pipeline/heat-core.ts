import { join } from "node:path"
import {
  type HeatBoundaryRow,
  type HeatResults,
  type LoadpathError,
  type ResultLocation,
  type ResultSummary,
  formatNumber,
  formatPercent,
} from "@loadpath/contracts"
import type { Refinement, VolumeMesh } from "@loadpath/mesher-gmsh"
import { type HeatFrame, type HeatResult, solve } from "@loadpath/solver-calculix"
import { Result } from "effect"
import { meshMaterials, solverMaterials } from "./body-materials.ts"
import { type Skin, buildSkin } from "./fields.ts"
import { type MappedBoundary, heatBoundaries } from "./heat-request.ts"
import { regionAt } from "./regions.ts"
import type { MeshPlan } from "./request.ts"
import { type AnalysisInput, type Meshed, fromAdapter, meshOn, run } from "./run.ts"
import { elementSizeAround } from "./singularity.ts"

/*
 * What the heat studies share (docs/specs/study-types/05, 07, 08): mesh, map the thermal items,
 * solve the heat step, and judge it. The balance of heat in against heat out is worked out by the
 * solver adapter from the solved field (heat-flows.ts) and judged here like equilibrium; the
 * convergence check solves again on a mesh refined around the hottest point.
 */

export type Check = ResultSummary["quality"]["checks"][number]

/** A heat solve on one mesh, with the items its boundaries came from. */
export interface HeatPass {
  readonly meshed: Meshed
  readonly plan: MeshPlan
  readonly boundaries: readonly MappedBoundary[]
  readonly result: HeatResult
}

/** The temperatures and heat flux a run publishes for plots, probes and renders. */
export interface HeatSolution {
  readonly mesh: VolumeMesh
  readonly skin: Skin
  /** °C per node. */
  readonly temperature: Float64Array
  /** W/m² per node: the heat flux's magnitude. */
  readonly heatFlux: Float64Array
  /** The instant shown, s; null for a steady state. */
  readonly time: number | null
}

/** Heat flux magnitude per node, W/m² (ccx writes mW/mm², 1 mW/mm² is 1000 W/m²). */
const fluxMagnitude = (flux: Float64Array): Float64Array => {
  const out = new Float64Array(flux.length / 3)
  for (let n = 0; n < out.length; n++)
    out[n] = 1000 * Math.hypot(flux[3 * n] ?? 0, flux[3 * n + 1] ?? 0, flux[3 * n + 2] ?? 0)
  return out
}

export const heatSolutionOf = (
  mesh: VolumeMesh,
  frame: HeatFrame,
  steady: boolean,
): HeatSolution => ({
  mesh,
  skin: buildSkin(mesh, false),
  temperature: frame.temperature,
  heatFlux: fluxMagnitude(frame.flux),
  time: steady ? null : frame.time,
})

/** Mesh the part with `plan` in `dir`, map the thermal items and solve the heat step. */
export const heatPass = async (
  input: AnalysisInput,
  plan: MeshPlan,
  dir: string,
  progress: { readonly meshing: number; readonly solving: number },
  settings: {
    readonly initial: number
    readonly transient: { readonly duration: number; readonly refine: 1 | 2 } | null
  },
  meshedAlready?: Meshed,
): Promise<Result.Result<HeatPass, LoadpathError>> => {
  const meshed =
    meshedAlready === undefined
      ? await meshOn(input, plan, dir, ["meshing", progress.meshing])
      : Result.succeed(meshedAlready)
  if (Result.isFailure(meshed)) return Result.fail(meshed.failure)
  const { mesh, patches } = meshed.success
  const materials = meshMaterials(input.ready, mesh.bodies)
  if (Result.isFailure(materials)) return Result.fail(materials.failure)
  const boundaries = heatBoundaries(input.ready, mesh, patches)
  if (Result.isFailure(boundaries)) return Result.fail(boundaries.failure)
  input.onProgress("solving", progress.solving)
  const solved = await run(
    solve("heat", {
      mesh: { nodes: mesh.nodes, elements: mesh.elements },
      materials: solverMaterials(materials.success),
      boundaries: boundaries.success.map((b) => b.boundary),
      initial: settings.initial,
      transient: settings.transient,
      workDir: join(dir, settings.transient?.refine === 2 ? "halved" : "heat"),
    }),
    input,
  )
  if (Result.isFailure(solved)) return Result.fail(fromAdapter(solved.failure))
  return Result.succeed({
    meshed: meshed.success,
    plan,
    boundaries: boundaries.success,
    result: solved.success,
  })
}

/** The node and value of a field's largest (or smallest) entry. */
const extremeNode = (values: Float64Array, largest: boolean): { node: number; value: number } => {
  let node = 0
  let value = largest ? -Infinity : Infinity
  values.forEach((v, n) => {
    if (largest ? v > value : v < value) {
      value = v
      node = n
    }
  })
  return { node, value }
}

const nodeAt = (mesh: VolumeMesh, n: number): readonly [number, number, number] => [
  mesh.nodes[3 * n] ?? 0,
  mesh.nodes[3 * n + 1] ?? 0,
  mesh.nodes[3 * n + 2] ?? 0,
]

/** A field's extreme as a summary location, named in place words. */
export const locate = (
  input: AnalysisInput,
  mesh: VolumeMesh,
  values: Float64Array,
  largest: boolean,
  globalSize: number,
): ResultLocation & { readonly node: number } => {
  const { node, value } = extremeNode(values, largest)
  const at = nodeAt(mesh, node)
  const tolerance = elementSizeAround(mesh, node, globalSize)
  return {
    value,
    at: [...at],
    region: regionAt(input.ready.geometry, mesh, [...at], tolerance).name,
    node,
  }
}

/** W per item, positive in, from the adapter's mW. */
export const boundaryRows = (
  boundaries: readonly MappedBoundary[],
  heat: readonly number[],
): HeatBoundaryRow[] =>
  boundaries.map((b, i) => ({
    itemId: b.itemId,
    name: b.name,
    kind: b.kind,
    heat: (heat[i] ?? NaN) / 1000,
  }))

/** Heat in, heat out (both ≥ 0, W) and their mismatch, % of the larger. */
export const balanceOf = (rows: readonly HeatBoundaryRow[]) => {
  const into = rows.reduce((s, r) => s + Math.max(0, r.heat), 0)
  const out = rows.reduce((s, r) => s + Math.max(0, -r.heat), 0)
  const scale = Math.max(into, out)
  return { in: into, out, residualPct: scale > 0 ? (100 * Math.abs(into - out)) / scale : 0 }
}

/** Heat in = heat out within 0.1 % passes, within 1 % warns; beyond, the run is refused. */
const BALANCE_PASS = 0.1
const BALANCE_WARN = 1

export const heatBalanceCheck = (balance: ReturnType<typeof balanceOf>): Check => {
  const { residualPct } = balance
  const amounts = `${formatNumber(balance.in, 4)} W in, ${formatNumber(balance.out, 4)} W out`
  if (residualPct <= BALANCE_PASS)
    return {
      id: "heatBalance",
      status: "pass",
      message: `Heat in equals heat out within ${formatPercent(residualPct)} (${amounts}; limit 0.1%).`,
      value: residualPct,
    }
  return {
    id: "heatBalance",
    status: residualPct <= BALANCE_WARN ? "warn" : "fail",
    message: `Heat in and heat out differ by ${formatPercent(residualPct)} (${amounts}; limit 0.1%)${residualPct <= BALANCE_WARN ? "" : ": the temperatures are not trusted"}.`,
    value: residualPct,
  }
}

/** The coldest temperature a boundary sets: the base a rise is measured from. */
export const coldestBoundary = (boundaries: readonly MappedBoundary[]): number | null => {
  const temps = boundaries.flatMap((b) => {
    const x = b.boundary
    return x.kind === "temperature"
      ? [x.value]
      : x.kind === "convection" || x.kind === "radiation"
        ? [x.ambient]
        : []
  })
  return temps.length === 0 ? null : Math.min(...temps)
}

/** The refinement that halves the elements around a point, for the convergence solve. */
export const refinedAround = (plan: MeshPlan, mesh: VolumeMesh, node: number): MeshPlan => {
  const local = elementSizeAround(mesh, node, plan.globalSize)
  const around: Refinement = {
    by: "around",
    around: { center: [...nodeAt(mesh, node)], radius: 4 * local },
    size: local / 2,
  }
  return { ...plan, refinements: [...plan.refinements, around] }
}

/** A convergence result with where to refine further. */
export interface HeatConvergence extends NonNullable<HeatResults["convergence"]> {
  readonly at: readonly [number, number, number]
  readonly radius: number
  readonly size: number
}

/** Peak rise moves ≤ 2 % passes, ≤ 5 % warns, else fails (docs/specs/study-types/05 §7). */
const RISE_PASS = 2
const RISE_WARN = 5

export const heatConvergenceCheck = (c: HeatConvergence): Check => {
  const worst = Math.max(c.risePct, c.heatPct)
  const what = `The hottest point moved from ${formatNumber(c.first)} °C to ${formatNumber(c.refined)} °C on a mesh refined around it (${formatPercent(c.risePct)} of its rise), and the boundary heat by ${formatPercent(c.heatPct)} of the heat in`
  return worst <= RISE_PASS
    ? { id: "convergence", status: "pass", message: `${what} (limit 2%).`, value: worst }
    : {
        id: "convergence",
        status: worst <= RISE_WARN ? "warn" : "fail",
        message: `${what} (limit 2%): ${worst <= RISE_WARN ? "refine the mesh there to be sure" : "the temperatures depend on the mesh, so they are not trusted"}.`,
        value: worst,
        fix: {
          cmd: "mesh.refine",
          around: { center: [...c.at], radius: `${formatNumber(c.radius, 3)} mm` },
          size: `${formatNumber(c.size, 3)} mm`,
        },
      }
}

/** Compare the first and the refined solve: the hottest point's rise and each boundary's heat. */
export const compareSolves = (
  first: { readonly peak: number; readonly rows: readonly HeatBoundaryRow[] },
  refined: {
    readonly peak: number
    readonly rows: readonly HeatBoundaryRow[]
    readonly at: readonly [number, number, number]
    readonly localSize: number
  },
  base: number,
): HeatConvergence => {
  const rise = Math.abs(refined.peak - base)
  const into = balanceOf(refined.rows).in
  const heatPct = Math.max(
    0,
    ...refined.rows.map((r, i) =>
      into > 0 ? (100 * Math.abs(r.heat - (first.rows[i]?.heat ?? r.heat))) / into : 0,
    ),
  )
  return {
    first: first.peak,
    refined: refined.peak,
    risePct: rise > 0 ? (100 * Math.abs(refined.peak - first.peak)) / rise : 0,
    heatPct,
    at: refined.at,
    radius: 4 * refined.localSize,
    size: refined.localSize / 2,
  }
}

/** The heat budget in one sentence: "15.0 W in; 13.1 W leaves by convection and 1.9 W by radiation." */
export const budgetSentence = (rows: readonly HeatBoundaryRow[]): string => {
  const into = rows.reduce((s, r) => s + Math.max(0, r.heat), 0)
  const byKind = new Map<HeatBoundaryRow["kind"], number>()
  for (const r of rows) if (r.heat < 0) byKind.set(r.kind, (byKind.get(r.kind) ?? 0) - r.heat)
  const how: { readonly [K in HeatBoundaryRow["kind"]]: string } = {
    convection: "by convection",
    radiation: "by radiation",
    temperature: "through the fixed temperatures",
    heatFlux: "through the heat flux",
    heatPower: "through the heat power",
  }
  const leaves = [...byKind.entries()].map(
    ([k, w], i) => `${formatNumber(w, 3)} W${i === 0 ? " leaves" : ""} ${how[k]}`,
  )
  return `${formatNumber(into, 3)} W in${leaves.length === 0 ? "" : `; ${leaves.join(" and ")}`}.`
}

/** What every heat summary says it did not model (docs/specs/study-types/05 §7). */
export const HEAT_ASSUMPTIONS = [
  "Properties are constant, at room temperature: conductivity and specific heat do not change with temperature.",
  "Bodies that touch conduct perfectly across their shared faces: no contact conductance.",
  "Radiating faces see only the surroundings, not each other.",
] as const
