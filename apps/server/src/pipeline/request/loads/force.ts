import { scale } from "@loadpath/contracts"
import { targetFaces } from "@loadpath/study"
import { Result } from "effect"
import { directionOn } from "../direction.ts"
import { collect } from "../mesh-sets.ts"
import { type LoadRequest, notBuilt } from "../types.ts"

export const FORCE_REQUEST: LoadRequest<"force"> = (c, item, { geometry, mesh }) => {
  if (item.target === null) return notBuilt(item)
  const faces = collect(targetFaces(item.target), mesh.faceElementFaces)
  return Result.flatMap(directionOn(item, geometry), (direction) =>
    direction === null
      ? Result.succeed([])
      : Result.map(faces, (f) => [
          { kind: "faceForce", faces: f, total: scale(direction.vector, c.value.value) },
        ]),
  )
}
