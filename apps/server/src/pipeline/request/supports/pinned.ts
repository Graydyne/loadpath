import type { Support } from "@loadpath/solver-calculix"
import { axisMembers } from "@loadpath/study"
import { Result } from "effect"
import { allOf, facesOf, nodesOf } from "../mesh-sets.ts"
import type { SupportRequest } from "../types.ts"

/** One solver support per hole, each turning about its own axis. */
export const PINNED_REQUEST: SupportRequest = (item, { geometry, mesh }) =>
  Result.flatMap(
    axisMembers(item.target, geometry, "pinned support", 'a "fixed" or "sliding" support'),
    (members) =>
      allOf(
        members.map((m) =>
          Result.map(nodesOf(facesOf(m.faces), mesh), (nodes): Support => ({
            kind: "pinned",
            nodes,
            axis: m.axis,
          })),
        ),
      ),
  )
