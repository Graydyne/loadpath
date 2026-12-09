import { type Vec3, formatVector, plural as countOf, printsAsAxis } from "@loadpath/contracts"

/*
 * Words around numbers for agent and terminal text. The numbers themselves are formatted by
 * @loadpath/contracts (format.ts), as everywhere else in Loadpath.
 */

const AXES: readonly [string, Vec3][] = [
  ["+X", [1, 0, 0]],
  ["-X", [-1, 0, 0]],
  ["+Y", [0, 1, 0]],
  ["-Y", [0, -1, 0]],
  ["+Z", [0, 0, 1]],
  ["-Z", [0, 0, -1]],
]

/** "+Z" for a unit vector on an axis to the printed precision, else the vector. */
export const direction = (v: Vec3): string => {
  const axis = AXES.find(([, a]) => printsAsAxis(v, a))
  return axis === undefined ? formatVector(v) : axis[0]
}

/** Axis of a hole or boss: the sign is arbitrary, so "Z" rather than "+Z". */
export const axisName = (v: Vec3): string => {
  const d = direction(v)
  return d.length === 2 ? d.slice(1) : d
}

export const magnitude = (v: Vec3): number => Math.hypot(v[0], v[1], v[2])

/** "1 face", "3 faces", "26,001 nodes". */
export const plural = (n: number, word: string, many = `${word}s`): string =>
  countOf(n, { one: word, other: many })
