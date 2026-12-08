import { targetFaces } from "@loadpath/study"
import { Result } from "effect"
import { collect } from "../mesh-sets.ts"
import { type LoadRequest, notBuilt } from "../types.ts"

export const PRESSURE_REQUEST: LoadRequest<"pressure"> = (c, item, { mesh }) =>
  item.target === null
    ? notBuilt(item)
    : Result.map(collect(targetFaces(item.target), mesh.faceElementFaces), (faces) => [
        { kind: "pressure", faces, value: c.value.value },
      ])
