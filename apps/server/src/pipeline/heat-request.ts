import { type ItemId, type LoadpathError, loadpathError } from "@loadpath/contracts"
import type { PatchRegion, VolumeMesh } from "@loadpath/mesher-gmsh"
import type { HeatBoundary, TimeProfile } from "@loadpath/solver-calculix"
import { type ItemOf, itemLabel, itemsOf, targetFaces } from "@loadpath/study"
import type { ReadyStudy } from "@loadpath/session-core"
import { Result } from "effect"
import { meshFor } from "./request.ts"
import { collect, nodesOf } from "./request/mesh-sets.ts"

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

type Thermal = ItemOf<"thermal">

const profileOf = (item: Thermal): TimeProfile | undefined => {
  const c = item.command
  const points =
    c.kind === "temperature"
      ? c.profile?.map((p) => [p.at.value, p.value.value] as const)
      : c.kind === "heatFlux" || c.kind === "heatPower"
        ? c.profile?.map((p) => [p.at.value, p.factor] as const)
        : undefined
  const [first, ...rest] = points ?? []
  return first === undefined ? undefined : [first, ...rest]
}

const withProfile = <B extends HeatBoundary>(b: B, profile: TimeProfile | undefined): B =>
  profile === undefined ? b : { ...b, profile }

/** One item as a solver boundary on `mesh` (the patch's region when it is on one). */
const boundaryOf = (
  item: Thermal,
  mesh: VolumeMesh,
): Result.Result<HeatBoundary, LoadpathError> => {
  const c = item.command
  const faces = item.target === null ? [] : [...targetFaces(item.target)]
  const elementFaces = () => collect(faces, mesh.faceElementFaces)
  const profile = profileOf(item)
  switch (c.kind) {
    case "temperature":
      return Result.map(nodesOf(faces, mesh), (nodes) =>
        withProfile({ kind: "temperature", nodes, value: c.value.value }, profile),
      )
    case "convection": {
      const h = c.coefficient?.value
      if (h === undefined)
        return Result.fail(
          loadpathError(
            "InvalidCommand",
            "A convection works its film coefficient out from the air, which this build cannot do yet.",
            'Give the convection a "coefficient" with item.update.',
          ),
        )
      return Result.map(elementFaces(), (f) => ({
        kind: "convection",
        faces: f,
        h,
        ambient: c.ambient.value,
      }))
    }
    case "heatFlux":
      return Result.map(elementFaces(), (f) =>
        withProfile({ kind: "flux", faces: f, value: c.value.value }, profile),
      )
    case "heatPower":
      return item.target === null
        ? Result.succeed(withProfile({ kind: "bodyPower", total: c.value.value }, profile))
        : Result.map(elementFaces(), (f) =>
            withProfile({ kind: "facePower", faces: f, total: c.value.value }, profile),
          )
    case "radiation":
      return Result.map(elementFaces(), (f) => ({
        kind: "radiation",
        faces: f,
        emissivity: c.emissivity,
        ambient: c.ambient.value,
      }))
  }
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
      boundaryOf(item, m),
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
