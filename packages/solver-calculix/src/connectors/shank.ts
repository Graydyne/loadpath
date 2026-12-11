import { num } from "../cards.ts"
import type { KnottedBeamNode } from "../equations.ts"
import { add, cross, norm, scale, sub, unit } from "../math.ts"
import type { Vec3 } from "../types.ts"
import type { Allocator } from "./nodes.ts"

/*
 * A bolt's shank as ccx can carry it (spike beam-rotation-equation, assemblies spec 08 section 6):
 * one B32 element of circular section (B31 refuses `SECTION=CIRC`), the diameter twice on the data
 * line, and at each end node a free 1 mm B32 stub of half the diameter across the axis. The stub
 * makes the end node a knot, the only kind of beam node whose rotational equation terms ccx keeps
 * (gen3dmpc.f); it also spreads an end force over the section rigidly (without it a B32 bar pulled
 * at its end is 27% too soft). This is the only place a `KnottedBeamNode` is made, so a rotational
 * equation term cannot be written on a node without its stub.
 */

/** Stub length, mm, and its share of the shank's diameter. */
const STUB_LENGTH = 1
const STUB_DIAMETER = 0.5

/** A unit vector square to `axis`: across it from the global axis it is least along. */
export const across = (axis: Vec3): Vec3 => {
  const a = unit(axis)
  const least = [0, 1, 2].reduce((m, k) => (Math.abs(a[k] ?? 0) < Math.abs(a[m] ?? 0) ? k : m), 0)
  const e: Vec3 = [least === 0 ? 1 : 0, least === 1 ? 1 : 0, least === 2 ? 1 : 0]
  return unit(cross(a, e))
}

const vec = (v: Vec3) => v.map(num).join(", ")

/** The brand's one maker: called only on a shank's end nodes, each of which gets a stub below. */
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the brand's one maker
const knot = (node: number): KnottedBeamNode => node as KnottedBeamNode

export interface Shank {
  /** The two end nodes, knotted. */
  readonly ends: readonly [KnottedBeamNode, KnottedBeamNode]
  /** Its nodes, its stubs' and their elements and sections. */
  readonly write: (out: string[]) => void
}

/** A knotted B32 shank from `from` to `to`, of `diameter` mm, in material `material`. */
export const knottedShank = (
  allocate: Allocator,
  set: string,
  from: Vec3,
  to: Vec3,
  diameter: number,
  material: string,
): Shank => {
  if (!(norm(sub(to, from)) > 0)) throw new Error("a shank needs two distinct ends")
  const axis = unit(sub(to, from))
  const side = across(axis)
  const a = allocate.node(from)
  const b = allocate.node(to)
  const mid = allocate.node(scale(add(from, to), 0.5))
  const shank = allocate.element()
  const stubs = [
    { end: a, at: from },
    { end: b, at: to },
  ].map(({ end, at }) => ({
    end,
    mid: allocate.node(add(at, scale(side, STUB_LENGTH / 2))),
    tip: allocate.node(add(at, scale(side, STUB_LENGTH))),
    element: allocate.element(),
  }))
  const mine = new Set([a, b, mid, ...stubs.flatMap((s) => [s.mid, s.tip])])
  return {
    // The stubs below make both ends knots.
    ends: [knot(a), knot(b)],
    write: (out) => {
      out.push(`*NODE, NSET=${set}N`)
      for (const n of allocate.nodes())
        if (mine.has(n.index)) out.push(`${n.index + 1}, ${vec(n.at)}`)
      out.push(
        `*ELEMENT, TYPE=B32, ELSET=${set}B`,
        `${shank + 1}, ${a + 1}, ${mid + 1}, ${b + 1}`,
        `*ELEMENT, TYPE=B32, ELSET=${set}K`,
      )
      for (const s of stubs) out.push(`${s.element + 1}, ${s.end + 1}, ${s.mid + 1}, ${s.tip + 1}`)
      out.push(
        `*BEAM SECTION, ELSET=${set}B, MATERIAL=${material}, SECTION=CIRC`,
        `${num(diameter)}, ${num(diameter)}`,
        vec(side),
        `*BEAM SECTION, ELSET=${set}K, MATERIAL=${material}, SECTION=CIRC`,
        `${num(STUB_DIAMETER * diameter)}, ${num(STUB_DIAMETER * diameter)}`,
        vec(axis),
      )
    },
  }
}
