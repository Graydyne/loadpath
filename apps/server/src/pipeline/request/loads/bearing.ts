import { scale } from "@loadpath/contracts"
import type { Load } from "@loadpath/solver-calculix"
import { bearingGeometry } from "@loadpath/study"
import { Result } from "effect"
import { directionOn } from "../direction.ts"
import { allOf, collect, facesOf } from "../mesh-sets.ts"
import { type LoadRequest, notBuilt } from "../types.ts"

/** Several holes share the load in proportion to their bearing area. */
export const BEARING_REQUEST: LoadRequest<"bearing"> = (c, item, { geometry, mesh }) => {
  const target = item.target
  if (target === null) return notBuilt(item)
  return Result.flatMap(directionOn(item, geometry), (direction) =>
    direction === null
      ? Result.succeed([])
      : // The direction bearingGeometry gives is turned square to the holes: the solver's to push.
        Result.flatMap(
          bearingGeometry(target, direction, geometry),
          ({ members, direction: across }) => {
            const totalArea = members.reduce((sum, m) => sum + m.area, 0)
            return allOf(
              members.map((m) =>
                Result.map(collect(facesOf(m.faces), mesh.faceElementFaces), (faces): Load => ({
                  kind: "bearing",
                  faces,
                  total: scale(
                    across.vector,
                    c.value.value * (totalArea > 0 ? m.area / totalArea : 1 / members.length),
                  ),
                  axis: m.axis,
                })),
              ),
            )
          },
        ),
  )
}
