import type { ItemId, LoadpathError } from "@loadpath/contracts"
import type { PatchRegion, VolumeMesh } from "@loadpath/mesher-gmsh"
import type { HeatBoundary } from "@loadpath/solver-calculix"
import { type ItemOf, itemLabel, itemsOf } from "@loadpath/study"
import type { ReadyStudy } from "@loadpath/session-core"
import { Result } from "effect"
import { meshFor } from "./request.ts"
import { requestThermal } from "./request/thermals/kinds.ts"

/*
 * The study's thermal boundaries on a mesh (docs/specs/study-types/04 §6): one solver boundary per
 * active item, in item order, each knowing the item it reads back as. Values arrive in internal
 * units already (°C, mW, mW/mm², mW/(mm²·K)), so nothing is converted here.
 */

/** A solver boundary and the study item it came from. */
export interface MappedBoundary {
  readonly boundary: HeatBoundary
  readonly itemId: ItemId
  readonly name: string
  readonly kind: ItemOf<"thermal">["command"]["kind"]
}

/** The study's active thermal items as solver boundaries on `mesh`, in item order. */
export const heatBoundaries = (
  ready: ReadyStudy,
  mesh: VolumeMesh,
  patches: Readonly<Record<string, PatchRegion>>,
): Result.Result<readonly MappedBoundary[], LoadpathError> => {
  const out: MappedBoundary[] = []
  for (const item of itemsOf(ready.study, "thermal")) {
    if (item.suppressed) continue
    const mapped = Result.flatMap(meshFor(item.target, ready.geometry, mesh, patches), (m) =>
      requestThermal(item.command, item, m),
    )
    if (Result.isFailure(mapped)) return Result.fail(mapped.failure)
    out.push({
      boundary: mapped.success,
      itemId: item.id,
      name: itemLabel(item),
      kind: item.command.kind,
    })
  }
  return Result.succeed(out)
}
