import { type LoadpathError, type ThermalKind, loadpathError } from "@loadpath/contracts"
import type { VolumeMesh } from "@loadpath/mesher-gmsh"
import type { HeatBoundary, TimeProfile } from "@loadpath/solver-calculix"
import { type ItemOf, type ThermalOf, targetFaces } from "@loadpath/study"
import { Result } from "effect"
import { collect, nodesOf } from "../mesh-sets.ts"

/*
 * How each thermal kind becomes a solver heat boundary on a mesh, one entry per kind of the
 * contract's THERMAL_KINDS (as request/loads/ does for loads). Values arrive in internal units
 * already (°C, mW, mW/mm², mW/(mm²·K)), so nothing is converted here.
 */

type Thermal = ItemOf<"thermal">

/** A profile's points as the solver takes them, or none. */
const points = (
  profile: readonly (readonly [number, number])[] | undefined,
): TimeProfile | undefined => {
  const [first, ...rest] = profile ?? []
  return first === undefined ? undefined : [first, ...rest]
}

const withProfile = <B extends HeatBoundary>(b: B, profile: TimeProfile | undefined): B =>
  profile === undefined ? b : { ...b, profile }

type ThermalRequest<K extends ThermalKind> = (
  c: ThermalOf<K>,
  item: Thermal,
  mesh: VolumeMesh,
) => Result.Result<HeatBoundary, LoadpathError>

const facesOf = (item: Thermal) => (item.target === null ? [] : [...targetFaces(item.target)])
const elementFaces = (item: Thermal, mesh: VolumeMesh) =>
  collect(facesOf(item), mesh.faceElementFaces)

export const THERMAL_REQUEST: { readonly [K in ThermalKind]: ThermalRequest<K> } = {
  temperature: (c, item, mesh) =>
    Result.map(nodesOf(facesOf(item), mesh), (nodes) =>
      withProfile(
        { kind: "temperature", nodes, value: c.value.value },
        points(c.profile?.map((p) => [p.at.value, p.value.value] as const)),
      ),
    ),
  convection: (c, item, mesh) => {
    const h = c.coefficient?.value
    if (h === undefined)
      return Result.fail(
        loadpathError(
          "InvalidCommand",
          "A convection works its film coefficient out from the air, which this build cannot do yet.",
          'Give the convection a "coefficient" with item.update.',
        ),
      )
    return Result.map(elementFaces(item, mesh), (faces) => ({
      kind: "convection",
      faces,
      h,
      ambient: c.ambient.value,
    }))
  },
  heatFlux: (c, item, mesh) =>
    Result.map(elementFaces(item, mesh), (faces) =>
      withProfile(
        { kind: "flux", faces, value: c.value.value },
        points(c.profile?.map((p) => [p.at.value, p.factor] as const)),
      ),
    ),
  heatPower: (c, item, mesh) => {
    const profile = points(c.profile?.map((p) => [p.at.value, p.factor] as const))
    return item.target === null
      ? Result.succeed(withProfile({ kind: "bodyPower", total: c.value.value }, profile))
      : Result.map(elementFaces(item, mesh), (faces) =>
          withProfile({ kind: "facePower", faces, total: c.value.value }, profile),
        )
  },
  radiation: (c, item, mesh) =>
    Result.map(elementFaces(item, mesh), (faces) => ({
      kind: "radiation",
      faces,
      emissivity: c.emissivity,
      ambient: c.ambient.value,
    })),
}

/** One thermal item as a solver boundary on `mesh`, by its own kind's entry. */
export const requestThermal = <K extends ThermalKind>(
  c: ThermalOf<K> & { readonly kind: K },
  item: Thermal,
  mesh: VolumeMesh,
): Result.Result<HeatBoundary, LoadpathError> => {
  const request: ThermalRequest<K> = THERMAL_REQUEST[c.kind]
  return request(c, item, mesh)
}
