import { BOLT_SIZE, formatNumber, loadpathError } from "@loadpath/contracts"
import { Result } from "effect"
import { type BoltStack, boltStacks, sized, sizeMisfit } from "../../bolt-stacks"
import { targetFaces } from "../../model"
import { circleOnFace } from "../../patch"
import { faceName } from "../../places"
import type { ConnectorStudy } from "./types"

/*
 * A bolt through coaxial holes (assemblies spec 08), one per stack its `through` names. Preload is
 * spec 09's: the command takes a force, and until that build lands a set preload blocks the run
 * with plain words rather than being dropped.
 */

/** What a set preload says until spec 09 lands. */
export const PRELOAD_LATER = {
  message: "Preload arrives in a later step; remove it to run without preload.",
  fix: "Take the preload out of the bolt (item.update with preload: null), then run.",
} as const

export const BOLT_STUDY: ConnectorStudy<"bolt"> = {
  label: "Bolt",
  selectors: (c) => [c.through],
  short: (c, on) =>
    `Bolt ${c.size} ${c.grade ?? "8.8"}${c.preload === undefined ? "" : `, preload ${c.preload.text}`}${on === "" ? "" : ` through ${on}`}`,
  blocked: (c) => (c.preload === undefined ? null : PRELOAD_LATER),
  plan: (c, targets, geometry) => {
    if (c.into !== undefined)
      return Result.fail(
        loadpathError(
          "KindNotAvailable",
          "A bolt screwed into a tapped hole is not modelled yet; this build puts a nut on every bolt.",
          "Leave out into, so the bolt has a nut, or model the joint with a rigid link for now.",
        ),
      )
    const [through] = targets
    if (through === undefined)
      return Result.fail(loadpathError("InvalidCommand", "A bolt needs holes.", "Give through."))
    const stacks = boltStacks(geometry, targetFaces(through), "the target")
    if (Result.isFailure(stacks)) return Result.fail(stacks.failure)
    const out: BoltStack[] = []
    for (const stack of stacks.success) {
      const misfit = sizeMisfit(stack, c.size)
      if (misfit !== null) return Result.fail(misfit)
      const bolt = sized(stack, c.size)
      for (const bearing of [bolt.head, bolt.nut]) {
        const face = geometry.faces.get(bearing.face)
        if (face === undefined || !circleOnFace(geometry, face, bearing.centre, bearing.outer))
          return Result.fail(
            loadpathError(
              "InvalidCommand",
              `An ${c.size} head or nut (${formatNumber(2 * bearing.outer, 3)} mm across where it bears) runs off ${faceName(geometry.places, bearing.face)}: the hole is too close to an edge or another hole.`,
              `Pick a smaller size than ${c.size} (across flats ${BOLT_SIZE[c.size].acrossFlats} mm), or move the hole further from the edge.`,
            ),
          )
      }
      out.push(bolt)
    }
    return Result.succeed({ kind: "bolt", size: c.size, grade: c.grade ?? "8.8", stacks: out })
  },
}
