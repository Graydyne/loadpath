import {
  type FaceId,
  type FaceInfo,
  type ItemId,
  type LoadpathError,
  loadpathError,
  scale,
} from "@loadpath/contracts"
import { autoSize, type Refinement, type VolumeMesh } from "@loadpath/mesher-gmsh"
import type { Load, SolveRequest, Support } from "@loadpath/solver-calculix"
import {
  type LoadedGeometry,
  type LoadItem,
  type Study,
  type SupportItem,
  bearingGeometry,
  supportGeometry,
  targetFaces,
} from "@loadpath/study"
import { Result } from "effect"

/** A study that passed `checkStudy`: geometry loaded and a material assigned. */
export interface ReadyStudy {
  readonly study: Study
  readonly geometry: LoadedGeometry
  readonly material: NonNullable<Study["material"]>
}

export const readyStudy = (study: Study): ReadyStudy | null =>
  study.geometry.status === "loaded" && study.material !== null
    ? { study, geometry: study.geometry.geometry, material: study.material }
    : null

export interface MeshPlan {
  /** Global element size, mm. */
  readonly globalSize: number
  readonly refinements: readonly Refinement[]
}

const COARSE_FACTOR = 2
const FINE_FACTOR = 0.5

const unionBox = (geometry: LoadedGeometry) => {
  const boxes = geometry.index.bodies.map((b) => b.bbox)
  const min: [number, number, number] = [Infinity, Infinity, Infinity]
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity]
  for (const box of boxes) {
    for (const i of [0, 1, 2] as const) {
      min[i] = Math.min(min[i], box.min[i])
      max[i] = Math.max(max[i], box.max[i])
    }
  }
  return { min, max }
}

/** Global size from the study's mesh setting, and refinements from its mesh.refine items. */
export const meshPlan = ({ study, geometry }: ReadyStudy): MeshPlan => {
  const diameters = geometry.features.flatMap((f) => (f.kind === "planar" ? [] : [f.diameter]))
  const smallest = diameters.length === 0 ? undefined : Math.min(...diameters)
  const auto = autoSize(unionBox(geometry), smallest)
  const size = study.mesh.size
  const globalSize =
    size.preset === null
      ? size.size.value
      : size.preset === "coarse"
        ? auto * COARSE_FACTOR
        : size.preset === "fine"
          ? auto * FINE_FACTOR
          : auto
  const refinements = study.mesh.refinements
    .filter((r) => !r.suppressed)
    .map((r) => ({ faces: [...targetFaces(r.target)], size: r.command.size.value }))
  return { globalSize, refinements }
}

/** A solver request plus, for each solver support, the study item it came from. */
export interface MappedRequest {
  readonly request: SolveRequest
  readonly reactionOwners: readonly ItemId[]
}

const meshFaceMissing = (face: FaceId): LoadpathError =>
  loadpathError(
    "MeshFaceMissing",
    `The mesh has no elements on face ${face}, so a support or load on it cannot be applied.`,
    "Re-import the geometry (the file may have changed since it was loaded), then run again.",
  )

const collect = <A>(
  faces: readonly FaceId[],
  lookup: Readonly<Record<FaceId, readonly A[]>>,
): Result.Result<A[], LoadpathError> => {
  const out: A[] = []
  for (const face of faces) {
    const entries = lookup[face]
    if (entries === undefined) return Result.fail(meshFaceMissing(face))
    out.push(...entries)
  }
  return Result.succeed(out)
}

const uniqueNodes = (nodes: readonly number[]): number[] => [...new Set(nodes)]

const facesOf = (faces: readonly { readonly face: FaceInfo }[]): FaceId[] =>
  faces.map((f) => f.face.id)

/** The unique mesh nodes on `faces`. */
const nodesOf = (
  faces: readonly FaceId[],
  mesh: VolumeMesh,
): Result.Result<number[], LoadpathError> =>
  Result.map(collect(faces, mesh.faceNodeSets), uniqueNodes)

const allOf = <A>(
  parts: readonly Result.Result<A, LoadpathError>[],
): Result.Result<A[], LoadpathError> => {
  const out: A[] = []
  for (const part of parts) {
    if (Result.isFailure(part)) return Result.fail(part.failure)
    out.push(part.success)
  }
  return Result.succeed(out)
}

/** The support's faces as solver supports: one per hole for a pin, one per normal for sliding. */
const supportsOf = (
  item: SupportItem,
  geometry: LoadedGeometry,
  mesh: VolumeMesh,
): Result.Result<Support[], LoadpathError> =>
  Result.flatMap(supportGeometry(item.command.kind, item.target, geometry), (g) => {
    switch (g.kind) {
      case "fixed":
        return Result.map(
          nodesOf(
            g.faces.map((f) => f.id),
            mesh,
          ),
          (nodes): Support[] => [{ kind: "fixed", nodes }],
        )
      case "pinned":
        return allOf(
          g.members.map((m) =>
            Result.map(nodesOf(facesOf(m.faces), mesh), (nodes): Support => ({
              kind: "pinned",
              nodes,
              axis: m.axis,
            })),
          ),
        )
      case "sliding":
        return allOf(
          g.planes.map((p) =>
            Result.map(nodesOf(facesOf(p.faces), mesh), (nodes): Support => ({
              kind: "sliding",
              nodes,
              normal: p.normal,
            })),
          ),
        )
    }
  })

const loadsOf = (
  item: LoadItem,
  geometry: LoadedGeometry,
  mesh: VolumeMesh,
): Result.Result<Load[], LoadpathError> => {
  if (item.target === null) {
    const c = item.command
    return Result.succeed([{ kind: "gravity", accel: scale(c.direction.vector, c.value.value) }])
  }
  const c = item.command
  if (c.kind === "bearing") {
    // Several holes share the load in proportion to their bearing area.
    return Result.flatMap(bearingGeometry(item.target, geometry), ({ members }) => {
      const totalArea = members.reduce((sum, m) => sum + m.area, 0)
      return allOf(
        members.map((m) =>
          Result.map(collect(facesOf(m.faces), mesh.faceElementFaces), (faces): Load => ({
            kind: "bearing",
            faces,
            total: scale(
              c.direction.vector,
              c.value.value * (totalArea > 0 ? m.area / totalArea : 1 / members.length),
            ),
            axis: m.axis,
          })),
        ),
      )
    })
  }
  const faces = collect(targetFaces(item.target), mesh.faceElementFaces)
  if (Result.isFailure(faces)) return Result.fail(faces.failure)
  switch (c.kind) {
    case "force":
      return Result.succeed([
        {
          kind: "faceForce",
          faces: faces.success,
          total: scale(c.direction.vector, c.value.value),
        },
      ])
    case "pressure":
      return Result.succeed([{ kind: "pressure", faces: faces.success, value: c.value.value }])
    case "remote":
      return Result.succeed([
        {
          kind: "remote",
          faces: faces.success,
          total: scale(c.direction.vector, c.value.value),
          point: c.point,
        },
      ])
  }
}

/** Map the study's active supports and loads onto a mesh of its geometry. */
export const solveRequest = (
  ready: ReadyStudy,
  mesh: VolumeMesh,
  workDir: string,
): Result.Result<MappedRequest, LoadpathError> => {
  const { study, geometry, material } = ready
  const supports: Support[] = []
  const reactionOwners: ItemId[] = []
  for (const item of study.supports) {
    if (item.suppressed) continue
    const mapped = supportsOf(item, geometry, mesh)
    if (Result.isFailure(mapped)) return Result.fail(mapped.failure)
    for (const support of mapped.success) {
      supports.push(support)
      reactionOwners.push(item.id)
    }
  }
  const loads: Load[] = []
  for (const item of study.loads) {
    if (item.suppressed) continue
    const mapped = loadsOf(item, geometry, mesh)
    if (Result.isFailure(mapped)) return Result.fail(mapped.failure)
    loads.push(...mapped.success)
  }
  return Result.succeed({
    request: {
      mesh: { nodes: mesh.nodes, elements: mesh.elements },
      material: {
        E: material.properties.E,
        nu: material.properties.nu,
        density: material.properties.density,
      },
      supports,
      loads,
      workDir,
    },
    reactionOwners,
  })
}

/** Faces held by active supports, and faces carrying active loads (singularity boundaries). */
export const boundaryFaces = (
  study: Study,
): { readonly supported: ReadonlySet<FaceId>; readonly loaded: ReadonlySet<FaceId> } => ({
  supported: new Set(
    study.supports.filter((s) => !s.suppressed).flatMap((s) => [...targetFaces(s.target)]),
  ),
  loaded: new Set(
    study.loads
      .filter((l) => !l.suppressed && l.target !== null)
      .flatMap((l) => (l.target === null ? [] : [...targetFaces(l.target)])),
  ),
})
