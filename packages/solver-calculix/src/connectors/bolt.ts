import { num } from "../cards.ts"
import type { Equation, KnottedBeamNode } from "../equations.ts"
import { add, norm, scale, sub } from "../math.ts"
import { writeNodeSet, writeNodes } from "./nodes.ts"
import { knottedShank } from "./shank.ts"
import { type Spider, spiderEquations } from "./spider.ts"
import { type ConnectorWriter, connectorName, endForce, printForces, printedU } from "./types.ts"

/*
 * A bolt without preload (assemblies spec 08, as revised after spike beam-rotation-equation): a
 * spider on the head's bearing annulus and one on the nut's, and a knotted B32 shank between their
 * reference points whose end nodes follow each spider: translations its reference node's, rotations
 * (beam dofs 4 to 6) its rotation node's translations. The shank does not touch the hole walls
 * (clearance holes, no contact), so shear reaches the plates through the head and nut only.
 * The expanded circular section is 2.2% soft in torsion (spike); bolt torsion is reported, never
 * judged.
 */

/** Ties a knotted beam end to a spider: its translations to R's, its rotations to Θ's. */
const endEquations = (end: KnottedBeamNode, spider: Spider): Equation[] => [
  ...([1, 2, 3] as const).map((dof): Equation => ({
    terms: [
      { node: end, dof, coef: 1 },
      { node: spider.ref, dof, coef: -1 },
    ],
  })),
  ...(
    [
      [4, 1],
      [5, 2],
      [6, 3],
    ] as const
  ).map(([turn, dof]): Equation => ({
    terms: [
      { node: end, dof: turn, coef: 1 },
      { node: spider.rot, dof, coef: -1 },
    ],
  })),
]

export const BOLT_WRITER: ConnectorWriter<"bolt"> = {
  compile: (bolt, index, mesh, allocate) => {
    const name = connectorName(index)
    const spiders = [
      { end: bolt.head, at: bolt.headAt },
      { end: bolt.nut, at: bolt.nutAt },
    ].map(({ end, at }): Spider => ({
      nodes: end.nodes,
      ref: allocate.node(at),
      rot: allocate.node(at),
      at,
    }))
    const [head, nut] = spiders
    if (head === undefined || nut === undefined) throw new Error("a bolt has two ends")
    const material = `${name}M`
    const shank = knottedShank(allocate, name, bolt.headAt, bolt.nutAt, bolt.diameter, material)
    const plain = new Set(spiders.flatMap((s) => [s.ref, s.rot]))
    const centre = scale(add(bolt.headAt, bolt.nutAt), 0.5)
    return {
      dependent: [...head.nodes, ...nut.nodes],
      // The shank holds the two ends in all six directions.
      joins: [[...head.nodes, ...nut.nodes]],
      couplings: [],
      part: {
        id: `connector-${index + 1}`,
        equations: [
          ...spiders.flatMap((s) => spiderEquations(s, mesh)),
          ...endEquations(shank.ends[0], head),
          ...endEquations(shank.ends[1], nut),
        ],
        model: (out) => {
          writeNodes(
            out,
            `${name}R`,
            allocate.nodes().filter((n) => plain.has(n.index)),
          )
          spiders.forEach((s, k) => writeNodeSet(out, `${name}E${k + 1}`, s.nodes))
          out.push(
            `*MATERIAL, NAME=${material}`,
            "*ELASTIC",
            `${num(bolt.material.E)}, ${num(bolt.material.nu)}`,
          )
          shank.write(out)
        },
        output: (out) => {
          out.push(`*NODE PRINT, NSET=${name}R`, "U")
          spiders.forEach((_, k) => printForces(out, `${name}E${k + 1}`))
        },
      },
      read: (printed) => {
        const largest = (nodes: readonly number[]) =>
          Math.max(...nodes.map((n) => norm(printedU(printed, n))))
        return {
          centre,
          ends: spiders.map((s) => endForce(mesh, s.nodes, printed, centre)),
          relative: {
            u: sub(printedU(printed, nut.ref), printedU(printed, head.ref)),
            theta: sub(printedU(printed, nut.rot), printedU(printed, head.rot)),
            sizes: { u: largest([head.ref, nut.ref]), theta: largest([head.rot, nut.rot]) },
          },
        }
      },
    }
  },
}
