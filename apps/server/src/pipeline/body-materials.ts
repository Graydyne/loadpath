import { type LoadpathError, loadpathError } from "@loadpath/contracts"
import type { MeshBodies } from "@loadpath/mesher-gmsh"
import { type ReadyStudy, readyMaterials } from "@loadpath/session-core"
import type { Material as SolverMaterial, SolverMaterials } from "@loadpath/solver-calculix"
import type { Material } from "@loadpath/study"
import { Result } from "effect"

/*
 * Which material each element of a mesh is made of, from the study's bodies (assemblies spec 01).
 * One material for every body is the request it always was; more give the solver a table and an
 * index per element.
 */

/** Per mesh body (the index `elementBody` holds), the material it is solved with. */
export interface MeshMaterials {
  /** The distinct materials, in body order: `table[ofBody[b]]` is mesh body b's. */
  readonly table: readonly [Material, ...Material[]]
  readonly ofBody: readonly number[]
  readonly elementBody: Uint16Array
}

/** Each mesh body's material; refused when the mesh has a body the study does not. */
export const meshMaterials = (
  ready: ReadyStudy,
  bodies: MeshBodies,
): Result.Result<MeshMaterials, LoadpathError> => {
  const table = readyMaterials(ready)
  const ofBody: number[] = []
  for (const id of bodies.ids) {
    const body = ready.bodies.find((b) => b.body.id === id)
    if (body === undefined)
      return Result.fail(
        loadpathError(
          "MesherOutputInvalid",
          "The mesh has a body the part does not.",
          "Import the part again, then run.",
        ),
      )
    ofBody.push(table.indexOf(body.material))
  }
  return Result.succeed({ table, ofBody, elementBody: bodies.elementBody })
}

/**
 * A material as the solver takes it: elastic values, the thermal ones it has, and with plasticity
 * its cited true stress-strain curve (study.check refuses a plastic study without one).
 */
const solverMaterialOf =
  (plastic: boolean) =>
  ({ properties: p }: Material): SolverMaterial => ({
    E: p.E,
    nu: p.nu,
    density: p.density,
    ...(p.thermalConductivity === null || p.thermalConductivity === undefined
      ? {}
      : { conductivity: p.thermalConductivity }),
    ...(p.specificHeat === null || p.specificHeat === undefined
      ? {}
      : { specificHeat: p.specificHeat }),
    ...(p.thermalExpansion === null || p.thermalExpansion === undefined
      ? {}
      : { expansion: p.thermalExpansion }),
    ...(plastic && p.plastic !== undefined ? { plastic: p.plastic.points } : {}),
  })

/**
 * What the solver needs: one material, or a table and each element's index into it. With
 * `plastic`, each material yields on its true stress-strain curve (PRD H10).
 */
export const solverMaterials = (materials: MeshMaterials, plastic = false): SolverMaterials => {
  const solverOf = solverMaterialOf(plastic)
  const [first, ...rest] = materials.table
  const [second, ...more] = rest
  if (second === undefined) return { all: solverOf(first) }
  return {
    table: [solverOf(first), solverOf(second), ...more.map(solverOf)],
    ofElement: materials.elementBody.map((b) => materials.ofBody[b] ?? 0),
  }
}

/** Element `e`'s material. */
export const materialOfElement =
  (materials: MeshMaterials) =>
  (e: number): Material =>
    materials.table[materials.ofBody[materials.elementBody[e] ?? 0] ?? 0] ?? materials.table[0]

/** The material with the lowest yield (one without a yield only when none has one). */
export const weakestMaterial = (ready: ReadyStudy): Material =>
  readyMaterials(ready).reduce((weak, m) => {
    const [a, b] = [weak.properties.yield, m.properties.yield]
    return b !== null && (a === null || b < a) ? m : weak
  })
