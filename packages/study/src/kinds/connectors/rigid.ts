import { loadpathError } from "@loadpath/contracts"
import { Result } from "effect"
import { targetFaces } from "../../model"
import { type ConnectorStudy, centroidOf, facesOf } from "./types"

/** A rigid link (assemblies spec 07): its faces move as one stiff piece, about their centroid. */
export const RIGID_STUDY: ConnectorStudy<"rigid"> = {
  label: "Rigid Link",
  selectors: (c) => c.faces,
  short: (_, on) => `Rigid link${on === "" ? "" : ` between ${on}`}`,
  loadsPart: () => false,
  plan: (_, targets, geometry) => {
    const groups = targets.map((t) => [...targetFaces(t)])
    const faces = facesOf(geometry, groups.flat())
    if (faces.length === 0)
      return Result.fail(
        loadpathError("InvalidCommand", "A rigid link needs faces.", "Name the faces it joins."),
      )
    return Result.succeed({ kind: "rigid", groups, centre: centroidOf(faces) })
  },
}
