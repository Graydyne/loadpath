import type { Support } from "@loadpath/solver-calculix"
import { planeGroups } from "@loadpath/study"
import { Result } from "effect"
import { allOf, facesOf, nodesOf } from "../mesh-sets.ts"
import type { SupportRequest } from "../types.ts"

/** One solver support per normal: flat faces sharing a normal slide in their common plane. */
export const SLIDING_REQUEST: SupportRequest = (item, { geometry, mesh }) =>
  Result.flatMap(planeGroups(item.target, geometry), (planes) =>
    allOf(
      planes.map((p) =>
        Result.map(nodesOf(facesOf(p.faces), mesh), (nodes): Support => ({
          kind: "sliding",
          nodes,
          normal: p.normal,
        })),
      ),
    ),
  )
