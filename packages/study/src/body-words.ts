import type { Body, BodyId } from "@loadpath/contracts"
import type { LoadedGeometry } from "./features"

/*
 * Plain words for the bodies of an assembly. A body's handle ("body2") and Gmsh tag ("b3") are
 * for selectors and the mesh; a person only ever reads its CAD name or these words.
 */

const lowerFirst = (name: string): string =>
  /^[A-Z][a-z]/.test(name) ? `${name.charAt(0).toLowerCase()}${name.slice(1)}` : name

const ORDINALS = ["largest", "second largest", "third largest", "fourth largest", "fifth largest"]

/** Two bodies whose volumes differ by less than this share are the same size in words. */
const SAME_SIZE = 0.05

/**
 * Plain words for a body: its CAD name ("the steel strip"), or by size among the others ("the
 * larger body", "the third largest body"), or by place for two of a size ("the upper body").
 * Never a handle or a tag.
 */
export const bodyWords = (geometry: LoadedGeometry, id: BodyId): string => {
  const bodies = geometry.index.bodies
  const body = bodies.find((b) => b.id === id)
  if (body === undefined) return "a body that is no longer in the part"
  if (bodies.length === 1) return "the part"
  if (body.name !== null) {
    const named = bodies.filter((b) => b.name === body.name)
    const rank = named.indexOf(body)
    return named.length === 1
      ? `the ${lowerFirst(body.name)}`
      : `the ${lowerFirst(body.name)} (${rank + 1})`
  }
  const bySize = bodies.toSorted((a, b) => b.volume - a.volume)
  if (bodies.length === 2) {
    const [big, small] = bySize
    if (big !== undefined && small !== undefined && small.volume < (1 - SAME_SIZE) * big.volume)
      return body === big ? "the larger body" : "the smaller body"
    const other = bodies.find((b) => b !== body)
    return other === undefined ? "the part" : `the ${sideWords(body, other)} body`
  }
  const rank = bySize.indexOf(body)
  return `the ${ORDINALS[rank] ?? `number ${rank + 1} by size`} body`
}

/** Which side of `other` a body of the same size sits: "upper", "lower", "+X", … */
const sideWords = (body: Body, other: Body): string => {
  const d = [0, 1, 2].map((k) => (body.centroid[k] ?? 0) - (other.centroid[k] ?? 0))
  const axis = [0, 1, 2].reduce(
    (best, k) => (Math.abs(d[k] ?? 0) > Math.abs(d[best] ?? 0) ? k : best),
    0,
  )
  const up = (d[axis] ?? 0) > 0
  if (axis === 2) return up ? "upper" : "lower"
  return `${up ? "+" : "−"}${axis === 0 ? "X" : "Y"}`
}
