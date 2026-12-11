import { writeNodeSet, writeNodes } from "./nodes.ts"
import { spiderEquations } from "./spider.ts"
import { type ConnectorWriter, connectorName, endForce, printForces } from "./types.ts"

/*
 * A rigid link (assemblies spec 07): one spider over every group's faces, referenced at the
 * link's centre, so the groups move as one rigid piece. Its forces are what each group's nodes
 * pass to their body, read from ccx's RF there: ccx's own RF at a coupling's reference node "does
 * not work" (manual §7.80), and this one has no element anyway.
 */

export const RIGID_WRITER: ConnectorWriter<"rigid"> = {
  compile: (link, index, mesh, allocate) => {
    const name = connectorName(index)
    const nodes = [...new Set(link.groups.flatMap((g) => g.nodes))]
    const spider = {
      nodes,
      ref: allocate.node(link.centre),
      rot: allocate.node(link.centre),
      at: link.centre,
    }
    return {
      dependent: nodes,
      joins: [nodes],
      couplings: [],
      part: {
        id: `connector-${index + 1}`,
        equations: spiderEquations(spider, mesh),
        model: (out) => {
          writeNodes(
            out,
            `${name}N`,
            allocate.nodes().filter((n) => n.index === spider.ref || n.index === spider.rot),
          )
          link.groups.forEach((g, k) => writeNodeSet(out, `${name}E${k + 1}`, g.nodes))
        },
        output: (out) => link.groups.forEach((_, k) => printForces(out, `${name}E${k + 1}`)),
      },
      read: (printed) => ({
        centre: link.centre,
        ends: link.groups.map((g) => endForce(mesh, g.nodes, printed, link.centre)),
        relative: null,
        pretension: null,
      }),
    }
  },
}
