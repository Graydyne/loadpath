import {
  type FaceId,
  type LoadpathError,
  type HeatPointProbe,
  type HeatRegionProbe,
  type PointProbe,
  type ProbeResult,
  type RegionProbe,
  type PlacedProbe,
  type Selector,
  type Vec3,
  distance,
  formatNumber,
  loadpathError,
  staticResultsOf,
} from "@loadpath/contracts"
import { loadedGeometry, resolveSelector, targetFaces } from "@loadpath/study"
import { Result } from "effect"
import type { VolumeMesh } from "@loadpath/mesher-gmsh"
import { locatePoint, sampleAt } from "../pipeline/fields.ts"
import type { Solution } from "../pipeline/run.ts"
import type { HeatSolution } from "../pipeline/heat-core.ts"
import { nodeAt, regionAt } from "../pipeline/regions.ts"
import { trustedNamingTolerance } from "../pipeline/singularity.ts"
import { type RunResults, nearestNodeOf, noSolution } from "../results.ts"
import { faceReads, pointRead } from "./body-reads.ts"

/* results.probe: values at a point (interpolated) or over faces, each saying if it is trusted. */

const vec = (a: readonly number[]): Vec3 => [a[0] ?? 0, a[1] ?? 0, a[2] ?? 0]

const nodeStats = (mesh: VolumeMesh, values: Float64Array, of: readonly number[]) => {
  let min = Infinity
  let max = -Infinity
  let sum = 0
  let minNode = of[0] ?? 0
  let maxNode = of[0] ?? 0
  for (const n of of) {
    const value = values[n] ?? 0
    sum += value
    if (value < min) {
      min = value
      minNode = n
    }
    if (value > max) {
      max = value
      maxNode = n
    }
  }
  return {
    min,
    max,
    mean: sum / of.length,
    minAt: nodeAt(mesh, minNode),
    maxAt: nodeAt(mesh, maxNode),
  }
}

const isPoint = (at: PlacedProbe["at"]): at is Vec3 => Array.isArray(at)

const UNITS = { length: "mm", stress: "MPa" } as const

/**
 * Why a stress at `at` is not a real value: the excluded singularity nearest to it, by name.
 * Every untrusted node lies inside one, so a summary without singularities cannot reach here.
 */
const untrustedReason = (results: RunResults, at: Vec3): string => {
  const nearest = (staticResultsOf(results.analysis.summary)?.singularities ?? []).toSorted(
    (a, b) => distance(a.at, at) - distance(b.at, at),
  )[0]
  const where = nearest === undefined ? "an excluded singular region" : nearest.region
  return `Inside the excluded singular region at ${where}: the stress there kept growing when the mesh was refined, so it is not a real value. Read it a short distance away, or follow the singularity advice in results.summary.`
}

const withTrust = <A extends object>(
  value: A,
  trusted: boolean,
  results: RunResults,
  at: Vec3,
): (A & { trusted: true }) | (A & { trusted: false; untrustedReason: string }) =>
  trusted
    ? { ...value, trusted: true }
    : { ...value, trusted: false, untrustedReason: untrustedReason(results, at) }

export const probe = (
  results: RunResults,
  command: PlacedProbe,
): Result.Result<ProbeResult, LoadpathError> => {
  const solution = results.analysis.solution
  // A heat run alone has temperatures and no stress: its own probe.
  if (solution === null)
    return results.heat === null
      ? Result.fail(noSolution(results.analysis.summary))
      : heatProbe(results, results.heat.solution, command)
  const heat = results.heat?.solution ?? null
  if (isPoint(command.at))
    return Result.succeed(withHeatAt(pointProbe(results, solution, command.at), heat))
  return Result.flatMap(facesOf(results, command.at), (faces) =>
    Result.map(regionProbe(results, solution, faces), (p) => withHeatOver(p, heat, faces)),
  )
}

/** The faces a selector names on the solved study's part. */
const facesOf = (
  results: RunResults,
  selector: Selector,
): Result.Result<FaceId[], LoadpathError> => {
  const geometry = loadedGeometry(results.study)
  if (geometry === null) {
    return Result.fail(
      loadpathError(
        "NoGeometry",
        "The solved study has no geometry.",
        "Import a part and run again.",
      ),
    )
  }
  return Result.map(
    resolveSelector(selector, { geometry, selections: results.study.selections }),
    (members) => [...targetFaces({ selector, members, status: "ok" })],
  )
}

/** The mesh nodes on some faces; null when the mesh has none there. */
const faceNodes = (mesh: VolumeMesh, faces: readonly FaceId[]): number[] | null => {
  const nodes = [...new Set(faces.flatMap((f) => mesh.faceNodeSets[f] ?? []))]
  return nodes.length === 0 ? null : nodes
}

const meshFaceMissing = (faces: readonly FaceId[]): LoadpathError =>
  loadpathError(
    "MeshFaceMissing",
    `The solved mesh has no nodes on ${faces.join(", ")}.`,
    "Run the study again after re-importing the geometry.",
  )

/** Thermal stress: the heat solve's values at the point, on the same mesh as the stress. */
const withHeatAt = (p: PointProbe, heat: HeatSolution | null): PointProbe => {
  if (heat === null) return p
  const location = locatePoint(heat.mesh, p.at)
  return {
    ...p,
    temperature: sampleAt(heat.mesh, location, heat.temperature)[0] ?? 0,
    heatFlux: sampleAt(heat.mesh, location, heat.heatFlux)[0] ?? 0,
    units: { ...p.units, temperature: "°C", heatFlux: "W/m^2" },
  }
}

/** Thermal stress: the heat solve's values over the faces. */
const withHeatOver = (
  p: RegionProbe,
  heat: HeatSolution | null,
  faces: readonly FaceId[],
): RegionProbe => {
  const nodes = heat === null ? null : faceNodes(heat.mesh, faces)
  if (heat === null || nodes === null) return p
  const t = nodeStats(heat.mesh, heat.temperature, nodes)
  const q = nodeStats(heat.mesh, heat.heatFlux, nodes)
  return {
    ...p,
    temperature: { min: t.min, max: t.max, mean: t.mean, maxAt: t.maxAt },
    heatFlux: { min: q.min, max: q.max, mean: q.mean, maxAt: q.maxAt },
    units: { ...p.units, temperature: "°C", heatFlux: "W/m^2" },
  }
}

const pointProbe = (results: RunResults, solution: Solution, at: Vec3): PointProbe => {
  const { mesh, result } = solution.solved
  const geometry = loadedGeometry(results.study)
  const location = locatePoint(mesh, at)
  const sample = (field: Float64Array, width = 1) => sampleAt(mesh, location, field, width)
  const read = pointRead(results, solution, location, sample(result.vonMises)[0] ?? 0)
  return withTrust(
    {
      at,
      ...(read.body === undefined ? {} : { body: read.body }),
      method: location.kind === "inside" ? "interpolated" : "nearest-node",
      ...(location.kind === "nearest-node"
        ? {
            distance: location.distance,
            note: `The point is outside the part; values are from the nearest node, ${formatNumber(location.distance, 3)} mm away.`,
          }
        : {}),
      region:
        geometry === null
          ? "unknown"
          : regionAt(
              geometry,
              mesh,
              at,
              trustedNamingTolerance(solution.solved.globalSize, solution.assessments),
            ).name,
      vonMises: read.vonMises,
      displacement: vec(sample(result.displacement, 3)),
      displacementMagnitude: sample(solution.displacementMagnitude)[0] ?? 0,
      principal: vec(sample(result.principal, 3)),
      safetyFactor: read.safetyFactor,
      error: sample(solution.error)[0] ?? 0,
      ...(solution.plasticStrain === null
        ? {}
        : { plasticStrain: sample(solution.plasticStrain)[0] ?? 0 }),
      units: UNITS,
    },
    solution.trusted[nearestNodeOf(mesh, location, at)] === 1,
    results,
    at,
  )
}

const regionProbe = (
  results: RunResults,
  solution: Solution,
  faces: FaceId[],
): Result.Result<RegionProbe, LoadpathError> => {
  const { mesh } = solution.solved
  const nodes = [...new Set(faces.flatMap((f) => mesh.faceNodeSets[f] ?? []))]
  if (nodes.length === 0) {
    return Result.fail(
      loadpathError(
        "MeshFaceMissing",
        `The solved mesh has no nodes on ${faces.join(", ")}.`,
        "Run the study again after re-importing the geometry.",
      ),
    )
  }
  const trustedNodes = nodes.filter((n) => solution.trusted[n] === 1)
  // With no trusted node left, the statistics cover every node and say they are not real.
  const anyTrusted = trustedNodes.length > 0
  const stressNodes = anyTrusted ? trustedNodes : nodes
  const reads = faceReads(results, solution, faces, nodes)
  const vm = nodeStats(mesh, reads.vonMises, stressNodes)
  const disp = nodeStats(mesh, solution.displacementMagnitude, nodes)
  const sf = reads.safetyFactor === null ? null : nodeStats(mesh, reads.safetyFactor, stressNodes)
  const error = nodeStats(mesh, solution.error, stressNodes)
  const plastic =
    solution.plasticStrain === null ? null : nodeStats(mesh, solution.plasticStrain, stressNodes)
  return Result.succeed(
    withTrust(
      {
        faces,
        ...(reads.body === undefined ? {} : { body: reads.body }),
        nodes: nodes.length,
        vonMises: { min: vm.min, max: vm.max, mean: vm.mean, maxAt: vm.maxAt },
        displacementMagnitude: { min: disp.min, max: disp.max, mean: disp.mean, maxAt: disp.maxAt },
        safetyFactor:
          sf === null ? null : { min: sf.min, max: sf.max, mean: sf.mean, minAt: sf.minAt },
        error: { min: error.min, max: error.max, mean: error.mean, maxAt: error.maxAt },
        ...(plastic === null
          ? {}
          : {
              plasticStrain: {
                min: plastic.min,
                max: plastic.max,
                mean: plastic.mean,
                maxAt: plastic.maxAt,
              },
            }),
        excludedNodes: nodes.length - trustedNodes.length,
        note: "Mean is the plain average over the face nodes (not area-weighted).",
        units: UNITS,
      },
      anyTrusted,
      results,
      vm.maxAt,
    ),
  )
}

// ---------------------------------------------------------------------------------------------
// Heat: a thermal or transient thermal run alone, and the heat half of thermal stress.

const HEAT_UNITS = { length: "mm", temperature: "°C", heatFlux: "W/m^2" } as const

/** A heat run's values at a point or over faces: temperatures are always real values. */
const heatProbe = (
  results: RunResults,
  heat: HeatSolution,
  command: PlacedProbe,
): Result.Result<HeatPointProbe | HeatRegionProbe, LoadpathError> => {
  const { mesh } = heat
  if (isPoint(command.at)) {
    const at = command.at
    const location = locatePoint(mesh, at)
    const geometry = loadedGeometry(results.study)
    return Result.succeed({
      at,
      method: location.kind === "inside" ? "interpolated" : "nearest-node",
      ...(location.kind === "nearest-node"
        ? {
            distance: location.distance,
            note: `The point is outside the part; values are from the nearest node, ${formatNumber(location.distance, 3)} mm away.`,
          }
        : {}),
      region:
        geometry === null
          ? "unknown"
          : regionAt(geometry, mesh, at, results.analysis.summary.mesh.size).name,
      temperature: sampleAt(mesh, location, heat.temperature)[0] ?? 0,
      heatFlux: sampleAt(mesh, location, heat.heatFlux)[0] ?? 0,
      time: heat.time,
      units: HEAT_UNITS,
      trusted: true,
    })
  }
  return Result.flatMap(facesOf(results, command.at), (faces) => {
    const nodes = faceNodes(mesh, faces)
    if (nodes === null) return Result.fail(meshFaceMissing(faces))
    const t = nodeStats(mesh, heat.temperature, nodes)
    const q = nodeStats(mesh, heat.heatFlux, nodes)
    return Result.succeed({
      faces,
      nodes: nodes.length,
      temperature: { min: t.min, max: t.max, mean: t.mean, maxAt: t.maxAt },
      heatFlux: { min: q.min, max: q.max, mean: q.mean, maxAt: q.maxAt },
      time: heat.time,
      note: "Mean is the plain average over the face nodes (not area-weighted).",
      units: HEAT_UNITS,
      trusted: true,
    })
  })
}
