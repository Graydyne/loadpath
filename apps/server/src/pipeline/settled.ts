import type { Vec3 } from "@loadpath/contracts"
import type { VolumeMesh } from "@loadpath/mesher-gmsh"
import { Brand } from "effect"
import { nodeAt } from "./regions.ts"

/*
 * CalculiX adds a model up in a different order on every run with more than one thread, so the same
 * study's values differ in about their twelfth digit from run to run. A choice made by comparing
 * them (which place is highest, which hot spots to check) must come out the same every time, so it
 * is made on settled values, with equal ones told apart by where they are.
 */

/** Digits kept: as many as CalculiX prints, and far more than one mesh shares with another. */
const DIGITS = 6

/** A solved value without its rounding. */
const settled = (value: number): number => Number(value.toPrecision(DIGITS))

/** Two solved values that differ by no more than rounding. */
export const readTheSame = (a: number, b: number): boolean => settled(a) === settled(b)

/** A nodal field without the solver's rounding: the only kind the singularity check ranks. */
export type SettledField = Brand.Branded<Float64Array, "SettledField">
const asSettled = Brand.nominal<SettledField>()

export const settle = (field: Float64Array): SettledField => asSettled(field.map(settled))

/** Places in order of x, then y, then z: the same on every mesh of a part. */
export const comparePlaces = (a: Vec3, b: Vec3): number => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]

/** Nodes from the highest value down, equal ones in order of place. */
export const strongestFirst = (
  mesh: VolumeMesh,
  field: SettledField,
  nodes: Iterable<number>,
): number[] =>
  [...nodes].toSorted(
    (a, b) => (field[b] ?? 0) - (field[a] ?? 0) || comparePlaces(nodeAt(mesh, a), nodeAt(mesh, b)),
  )

/**
 * Of the nodes that read the same as `extreme` once settled, the first by place: a uniform field's
 * peak is named at one place, not wherever a run rounded up.
 */
export const firstPlaceOf = (
  mesh: VolumeMesh,
  values: Float64Array,
  nodes: Iterable<number>,
  extreme: number,
): number => {
  const value = settled(values[extreme] ?? 0)
  let first = extreme
  for (const n of nodes)
    if (
      settled(values[n] ?? 0) === value &&
      comparePlaces(nodeAt(mesh, n), nodeAt(mesh, first)) < 0
    )
      first = n
  return first
}
