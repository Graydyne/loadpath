import type { FaceId } from "@loadpath/contracts"
import { SAFETY_FACTOR_CAP, bodyWords, loadedGeometry, safetyFactorOf } from "@loadpath/study"
import type { PointLocation } from "../pipeline/fields.ts"
import type { Solution } from "../pipeline/run.ts"
import { type RunResults, safetyFactorAt } from "../results.ts"

/*
 * Reading stress body by body (assemblies spec 01, I5). On a part of two or more materials a node
 * where two bodies meet has one stress per body, so a read says which body it is in and takes
 * that body's own stress and yield. On one material every body reads the shared field.
 */

/** Stress at a place, as read in one body. */
export interface BodyRead {
  /** The body in words, on a part of several bodies; absent on one body. */
  readonly body?: string
  readonly vonMises: number
  readonly safetyFactor: number | null
}

/** The body's name in words ("the steel strip"), from the summary; absent on one body. */
const nameOf = (results: RunResults, solution: Solution, meshBody: number): string | undefined => {
  const ids = solution.solved.mesh.bodies.ids
  if (ids.length < 2) return undefined
  const id = ids[meshBody]
  const geometry = loadedGeometry(results.study)
  return id === undefined || geometry === null ? undefined : bodyWords(geometry, id)
}

const sfOf = (yieldStrength: number | null, vonMises: number): number | null =>
  yieldStrength === null ? null : safetyFactorOf(yieldStrength, vonMises)

/** The mesh bodies whose elements touch `node`. */
const bodiesAtNode = (solution: Solution, node: number): number[] => {
  const { elements, bodies } = solution.solved.mesh
  const found = new Set<number>()
  for (let e = 0; e < elements.length / 10; e++)
    for (let j = 0; j < 10; j++)
      if (elements[10 * e + j] === node) found.add(bodies.elementBody[e] ?? 0)
  return [...found].toSorted((a, b) => a - b)
}

/**
 * The stress at a located point: inside an element, in that element's body; at a node outside
 * the part, in the body there that is most stressed (the conservative read).
 */
export const pointRead = (
  results: RunResults,
  solution: Solution,
  location: PointLocation,
  shared: number,
): BodyRead => {
  const { mesh } = solution.solved
  const own = solution.bodyStress
  const candidates =
    location.kind === "inside"
      ? [mesh.bodies.elementBody[location.element] ?? 0]
      : bodiesAtNode(solution, location.node)
  if (own === null) {
    const body = candidates.length === 1 ? nameOf(results, solution, candidates[0] ?? 0) : undefined
    return {
      ...(body === undefined ? {} : { body }),
      vonMises: shared,
      safetyFactor: safetyFactorAt(results, shared),
    }
  }
  const reads = candidates.map((b) => {
    const field = own.vonMises[b] ?? new Float64Array()
    const vonMises =
      location.kind === "inside"
        ? location.weights.reduce(
            (sum, w, j) => sum + w * (field[mesh.elements[10 * location.element + j] ?? 0] ?? 0),
            0,
          )
        : (field[location.node] ?? 0)
    return { meshBody: b, vonMises }
  })
  const worst = reads.reduce((a, b) => (b.vonMises > a.vonMises ? b : a))
  const body = nameOf(results, solution, worst.meshBody)
  return {
    ...(body === undefined ? {} : { body }),
    vonMises: worst.vonMises,
    safetyFactor: sfOf(own.yields[worst.meshBody] ?? null, worst.vonMises),
  }
}

/** Per node of `nodes`, the stress and safety factor read in the bodies of `faces`. */
export const faceReads = (
  results: RunResults,
  solution: Solution,
  faces: readonly FaceId[],
  nodes: readonly number[],
): {
  readonly body?: string
  readonly vonMises: Float64Array
  readonly safetyFactor: Float64Array | null
} => {
  const { mesh, result } = solution.solved
  const meshBodies = [
    ...new Set(
      faces.flatMap((f) =>
        (mesh.faceElementFaces[f] ?? []).map(([element]) => mesh.bodies.elementBody[element] ?? 0),
      ),
    ),
  ]
  const body = meshBodies.length === 1 ? nameOf(results, solution, meshBodies[0] ?? 0) : undefined
  const named = body === undefined ? {} : { body }
  const own = solution.bodyStress
  if (own === null)
    return { ...named, vonMises: result.vonMises, safetyFactor: solution.safetyFactor }
  // Indexed by node like the shared fields, so the face statistics read either the same way.
  const vonMises = new Float64Array(result.vonMises.length)
  const anyYield = meshBodies.some((b) => (own.yields[b] ?? null) !== null)
  const safetyFactor = anyYield ? new Float64Array(result.vonMises.length) : null
  for (const n of nodes) {
    let worst = 0
    let least = Number.POSITIVE_INFINITY
    for (const b of meshBodies) {
      const s = own.vonMises[b]?.[n] ?? Number.NaN
      if (Number.isNaN(s)) continue
      worst = Math.max(worst, s)
      const sf = sfOf(own.yields[b] ?? null, s)
      if (sf !== null) least = Math.min(least, sf)
    }
    vonMises[n] = worst
    if (safetyFactor !== null) safetyFactor[n] = Number.isFinite(least) ? least : SAFETY_FACTOR_CAP
  }
  return { ...named, vonMises, safetyFactor }
}
