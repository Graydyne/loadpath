import { num } from "../cards.ts"
import type { Equation, KnottedBeamNode } from "../equations.ts"
import { add, cross, norm, scale, sub, unit } from "../math.ts"
import { writeNodeSet, writeNodes } from "./nodes.ts"
import { preloadedEnd } from "./pretension.ts"
import { across, knottedShank } from "./shank.ts"
import { type Spider, spiderEquations } from "./spider.ts"
import { type ConnectorWriter, connectorName, endForce, printForces, printedU } from "./types.ts"

/*
 * A bolt (assemblies spec 08, as revised after spike beam-rotation-equation): a spider on the
 * head's bearing annulus and one on the nut's, and a knotted B32 shank between their reference
 * points. Each spider follows its shank end: its reference node the end's translations, its
 * rotation node the end's rotations (beam dofs 4 to 6). The shank does not touch the hole walls
 * (clearance holes, no contact), so shear reaches the plates through the head and nut only. The
 * expanded circular section is 2.2% soft in torsion (spike); bolt torsion is reported, never
 * judged. A preloaded bolt's head end is joined through a pretension node instead
 * (connectors/pretension.ts, spec 09).
 *
 * The spider's plain nodes are the dependent terms, never the knotted end: a knot is a nonlinear
 * MPC in ccx, and a contact step, whose matrix structure ccx builds again as contact changes,
 * cascades an equation that makes a knot dependent wrongly (measured on ccx 2.24: a bolt between
 * plates in contact never converged that way, and converges in a few iterations this way).
 */

/** Ties a spider to a knotted beam end: R's translations to the end's, Θ's to its rotations. */
const endEquations = (end: KnottedBeamNode, spider: Spider): Equation[] => [
  ...([1, 2, 3] as const).map((dof): Equation => ({
    terms: [
      { node: spider.ref, dof, coef: 1 },
      { node: end, dof, coef: -1 },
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
      { node: spider.rot, dof, coef: 1 },
      { node: end, dof: turn, coef: -1 },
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
    const axis = unit(sub(bolt.nutAt, bolt.headAt))
    const pretension = bolt.preload === null ? null : allocate.node(bolt.headAt)
    const preloaded =
      pretension === null || bolt.preload === null
        ? null
        : preloadedEnd(shank.ends[0], head, pretension, axis, bolt.preload)
    const plain = new Set([
      ...spiders.flatMap((s) => [s.ref, s.rot]),
      ...(pretension === null ? [] : [pretension]),
    ])
    const centre = scale(add(bolt.headAt, bolt.nutAt), 0.5)
    // The same outputs in both steps: the first's end is the tightened bolt.
    const output = (out: string[]) => {
      out.push(`*NODE PRINT, NSET=${name}R`, "U")
      spiders.forEach((_, k) => printForces(out, `${name}E${k + 1}`))
    }
    const [side1, side2] = [cross(axis, across(axis)), across(axis)]
    return {
      dependent: [...head.nodes, ...nut.nodes],
      // The shank holds the two ends in all six directions; a preloaded one in all but along its
      // axis, where it pulls with its preload while tightened: the faces it clamps must hold that.
      joins:
        preloaded === null ? [[...head.nodes, ...nut.nodes]] : [[...head.nodes], [...nut.nodes]],
      couplings:
        preloaded === null
          ? []
          : [
              {
                sides: [head.nodes[0] ?? 0, nut.nodes[0] ?? 0],
                at: centre,
                translations: [side1, side2],
                rotations: [
                  [1, 0, 0],
                  [0, 1, 0],
                  [0, 0, 1],
                ],
              },
            ],
      part: {
        id: `connector-${index + 1}`,
        equations: [
          ...spiders.flatMap((s) => spiderEquations(s, mesh)),
          ...(preloaded?.equations ?? endEquations(shank.ends[0], head)),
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
        output,
        ...(preloaded === null ? {} : { twoStep: preloaded.steps, firstOutput: output }),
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
          pretension: pretension === null ? null : printedU(printed, pretension)[0],
        }
      },
    }
  },
}
