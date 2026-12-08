import { nodeAt, radialFrom } from "../../faces.ts"
import { norm, unit } from "../../math.ts"
import { type SupportPart, supportPartId } from "../types.ts"
import { checkDirection } from "./direction.ts"

/** Cylinder pin: radial and axial displacement zero, free to turn about the axis. */
export const PINNED_PART: SupportPart<"pinned"> = {
  check: (support, index) => checkDirection(support.axis.direction, index),
  part: (support, index, mesh) => {
    const a = unit(support.axis.direction)
    return {
      id: supportPartId(index),
      held: support.nodes.map((node) => {
        const radial = radialFrom(support.axis, nodeAt(mesh, node))
        // A node on the axis has no radial direction; only the axial constraint applies there.
        return { node, rows: norm(radial) > 0 ? [a, unit(radial)] : [a] }
      }),
    }
  },
}
