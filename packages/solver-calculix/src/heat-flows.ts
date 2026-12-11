import { forEachFacePoint } from "./faces.ts"
import { forEachVolumePoint } from "./loads.ts"
import { materialTable } from "./materials.ts"
import {
  ABSOLUTE_ZERO,
  type CompiledHeat,
  type HeatBoundary,
  STEFAN_BOLTZMANN,
  type TimeProfile,
  profileOf,
  temperatureSetName,
} from "./thermal-loads.ts"
import type { SolverMaterials, SolverMesh } from "./types.ts"

/*
 * The heat through each boundary, worked out by Loadpath from the solved temperatures, never
 * read from the solver's own claim (docs/specs/study-types/05 §7): convection ∫ h (T − T∞) dA
 * and radiation ∫ εσ(θ⁴ − θ∞⁴) dA over the faces with the 7-point rule loads use, a fixed
 * temperature's heat from the reaction ccx printed, less heat applied and plus film and radiation at its nodes (the print leaves those out), and heat
 * as applied. The thermal analogue of equilibrium: in a steady state they sum to zero, and a
 * deck that wrote a boundary on the wrong faces shows up as a residual.
 */

/** A profile's value at `time`: linear between points, held before the first and after the last. */
export const profileAt = (profile: TimeProfile, time: number): number => {
  const [first] = profile
  if (time <= first[0]) return first[1]
  for (let i = 1; i < profile.length; i++) {
    const [t1, v1] = profile[i] ?? first
    if (time <= t1) {
      const [t0, v0] = profile[i - 1] ?? first
      return t1 === t0 ? v1 : v0 + ((v1 - v0) * (time - t0)) / (t1 - t0)
    }
  }
  return (profile.at(-1) ?? first)[1]
}

/** How much of its heat a boundary applies at `time` (null: steady, all of it). */
const heatFactor = (b: HeatBoundary, time: number | null): number => {
  const profile = profileOf(b)
  return profile === undefined || time === null || b.kind === "temperature"
    ? 1
    : profileAt(profile, time)
}

/** The temperature at each face point, from the nodes' with the quadratic shape functions. */
const integrateFaces = (
  mesh: SolverMesh,
  faces: Parameters<typeof forEachFacePoint>[1],
  temperature: Float64Array,
  density: (t: number) => number,
): number => {
  let total = 0
  forEachFacePoint(mesh, faces, (nodes, p) => {
    let t = 0
    nodes.forEach((node, k) => (t += (p.n[k] ?? 0) * (temperature[node] ?? NaN)))
    total += density(t) * p.dA
  })
  return total
}

/**
 * Heat through each boundary at one moment, mW, positive into the part, in request order.
 * `printed` is the heat ccx printed per fixed-temperature set; `time` null for a steady state.
 */
export const boundaryHeat = (
  mesh: SolverMesh,
  boundaries: readonly HeatBoundary[],
  compiled: CompiledHeat,
  temperature: Float64Array,
  printed: ReadonlyMap<string, number>,
  time: number | null,
): number[] => {
  // ccx prints a held node's internal heat, which includes heat applied on that node (as RF
  // includes loads on supported nodes): subtract it to get what the boundary supplies.
  const appliedAt = (node: number): number =>
    boundaries.reduce(
      (sum, b, i) => sum + (compiled.nodalHeat[i]?.get(node) ?? 0) * heatFactor(b, time),
      0,
    )
  // Heat the faces' film and radiation carry away at each node, ∫ Nᵢ q dA, for the held nodes:
  // ccx's printed heat at a held node leaves it out (measured: a fin read 0.8% apart without it).
  const surfaceAt = new Map<number, number>()
  for (const b of boundaries) {
    if (b.kind !== "convection" && b.kind !== "radiation") continue
    const ambient = (b.ambient - ABSOLUTE_ZERO) ** 4
    forEachFacePoint(mesh, b.faces, (nodes, p) => {
      let t = 0
      nodes.forEach((node, n) => (t += (p.n[n] ?? 0) * (temperature[node] ?? NaN)))
      const q =
        b.kind === "convection"
          ? b.h * (t - b.ambient)
          : b.emissivity * STEFAN_BOLTZMANN * ((t - ABSOLUTE_ZERO) ** 4 - ambient)
      nodes.forEach((node, n) => {
        if (compiled.held.has(node))
          surfaceAt.set(node, (surfaceAt.get(node) ?? 0) + q * (p.n[n] ?? 0) * p.dA)
      })
    })
  }
  let k = -1
  return boundaries.map((b, i) => {
    switch (b.kind) {
      case "temperature": {
        k += 1
        const owned = compiled.owned[k] ?? []
        if (owned.length === 0) return 0
        const reaction = printed.get(temperatureSetName(k)) ?? NaN
        return owned.reduce(
          (sum, node) => sum - appliedAt(node) + (surfaceAt.get(node) ?? 0),
          reaction,
        )
      }
      case "convection":
        return -integrateFaces(mesh, b.faces, temperature, (t) => b.h * (t - b.ambient))
      case "radiation": {
        const ambient = (b.ambient - ABSOLUTE_ZERO) ** 4
        return -integrateFaces(
          mesh,
          b.faces,
          temperature,
          (t) => b.emissivity * STEFAN_BOLTZMANN * ((t - ABSOLUTE_ZERO) ** 4 - ambient),
        )
      }
      case "flux":
      case "facePower":
      case "bodyPower": {
        let total = 0
        for (const q of compiled.nodalHeat[i]?.values() ?? []) total += q
        return total * heatFactor(b, time)
      }
    }
  })
}

/**
 * Heat stored in the part since it was at `initial` everywhere, mJ: ∫ ρ c (T − T₀) dV, exact
 * for the quadratic temperature field with ccx's 4-point rule.
 */
export const storedHeat = (
  mesh: SolverMesh,
  materials: SolverMaterials,
  temperature: Float64Array,
  initial: number,
): number => {
  const table = materialTable(materials)
  const capacity = table.map((m) => m.density * (m.specificHeat ?? NaN))
  const of =
    "all" in materials
      ? () => capacity[0] ?? NaN
      : (e: number) => capacity[materials.ofElement[e] ?? 0] ?? NaN
  let stored = 0
  forEachVolumePoint(mesh, (e, ids, n, dV) => {
    let t = 0
    ids.forEach((node, k) => (t += (n[k] ?? 0) * (temperature[node] ?? NaN)))
    stored += of(e) * (t - initial) * dV
  })
  return stored
}
