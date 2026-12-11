import { num } from "../cards.ts"
import { norm, sub } from "../math.ts"
import { writeNodeSet, writeNodes } from "./nodes.ts"
import { spiderEquations } from "./spider.ts"
import { type ConnectorWriter, connectorName, endForce, printForces, printedU } from "./types.ts"

/*
 * A spring connector (assemblies spec 07): a spider on each end, both referenced at the spring's
 * centre, and SPRING2 elements between the two reference nodes (axial and shear) and the two
 * rotation nodes (torsion and bending, whose translations are rotations), on local axes from
 * `*ORIENTATION`. Spike spring-plain-nodes passed this exactly. Real stiffness values carry a
 * decimal point (`num` writes exponent form): `*SPRING` tells dofs from stiffness by it.
 */

/** Translational springs on the reference nodes, rotational on the rotation nodes. */
const DIRECTIONS = [
  { on: "ref", local: 1, of: "axial" },
  { on: "ref", local: 2, of: "shear" },
  { on: "ref", local: 3, of: "shear" },
  { on: "rot", local: 1, of: "torsion" },
  { on: "rot", local: 2, of: "bending" },
  { on: "rot", local: 3, of: "bending" },
] as const

export const SPRING_WRITER: ConnectorWriter<"spring"> = {
  compile: (spring, index, mesh, allocate) => {
    const name = connectorName(index)
    const { centre, axes, stiffness } = spring
    const ends = [spring.from, spring.to].map((end) => ({
      nodes: end.nodes,
      ref: allocate.node(centre),
      rot: allocate.node(centre),
      at: centre,
    }))
    const [from, to] = ends
    if (from === undefined || to === undefined) throw new Error("a spring has two ends")
    const plain = [from.ref, from.rot, to.ref, to.rot]
    const springs = DIRECTIONS.filter((d) => stiffness[d.of] > 0).map((d) => ({
      ...d,
      element: allocate.element(),
    }))
    const along = (k: 1 | 2 | 3) => (k === 1 ? axes[0] : k === 2 ? axes[1] : axes[2])
    const full = DIRECTIONS.every((d) => stiffness[d.of] > 0)
    return {
      dependent: [...from.nodes, ...to.nodes],
      joins: full ? [[...from.nodes, ...to.nodes]] : [[...from.nodes], [...to.nodes]],
      couplings:
        full || springs.length === 0
          ? []
          : [
              {
                sides: [from.nodes[0] ?? 0, to.nodes[0] ?? 0],
                at: centre,
                translations: springs.filter((s) => s.on === "ref").map((s) => along(s.local)),
                rotations: springs.filter((s) => s.on === "rot").map((s) => along(s.local)),
              },
            ],
      part: {
        id: `connector-${index + 1}`,
        equations: ends.flatMap((s) => spiderEquations(s, mesh)),
        model: (out) => {
          writeNodes(
            out,
            `${name}N`,
            allocate.nodes().filter((n) => plain.includes(n.index)),
          )
          ends.forEach((s, k) => writeNodeSet(out, `${name}E${k + 1}`, s.nodes))
          const [a, b] = axes
          out.push(
            `*ORIENTATION, NAME=${name}O, SYSTEM=RECTANGULAR`,
            [...a, ...b].map(num).join(", "),
          )
          for (const s of springs) {
            const set = `${name}S${s.on === "ref" ? "U" : "R"}${s.local}`
            const [n1, n2] = s.on === "ref" ? [from.ref, to.ref] : [from.rot, to.rot]
            out.push(
              `*ELEMENT, TYPE=SPRING2, ELSET=${set}`,
              `${s.element + 1}, ${n1 + 1}, ${n2 + 1}`,
              `*SPRING, ELSET=${set}, ORIENTATION=${name}O`,
              `${s.local}, ${s.local}`,
              num(stiffness[s.of]),
            )
          }
        },
        output: (out) => {
          out.push(`*NODE PRINT, NSET=${name}N`, "U")
          ends.forEach((_, k) => printForces(out, `${name}E${k + 1}`))
        },
      },
      read: (printed) => {
        const largest = (nodes: readonly number[]) =>
          Math.max(...nodes.map((n) => norm(printedU(printed, n))))
        return {
          centre,
          ends: ends.map((s) => endForce(mesh, s.nodes, printed, centre)),
          relative: {
            u: sub(printedU(printed, to.ref), printedU(printed, from.ref)),
            theta: sub(printedU(printed, to.rot), printedU(printed, from.rot)),
            sizes: { u: largest([from.ref, to.ref]), theta: largest([from.rot, to.rot]) },
          },
          pretension: null,
        }
      },
    }
  },
}
