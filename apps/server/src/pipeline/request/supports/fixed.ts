import type { Support } from "@loadpath/solver-calculix"
import { Result } from "effect"
import { nodesOf } from "../mesh-sets.ts"
import type { SupportRequest } from "../types.ts"

export const FIXED_REQUEST: SupportRequest = (item, { geometry, mesh }) =>
  Result.map(
    nodesOf(
      item.target.members.flatMap((m) =>
        m.faces.flatMap((ref) => (geometry.faces.get(ref.id) === undefined ? [] : [ref.id])),
      ),
      mesh,
    ),
    (nodes): Support[] => [{ kind: "fixed", nodes }],
  )
