import type {
  BoltGrade,
  BoltSize,
  ConnectorKind,
  ConnectorOf,
  FaceId,
  FaceInfo,
  LoadpathError,
  TargetSelector,
  Vec3,
} from "@loadpath/contracts"
import type { Result } from "effect"
import type { BoltStack } from "../../bolt-stacks"
import type { LoadedGeometry } from "../../features"
import type { Target } from "../../model"

/*
 * What each connector kind means to the study, one file per kind (kinds/connectors/<kind>.ts):
 * the selectors it resolves, its tree sentence, and what it solves as (`plan`), worked out again
 * from the geometry on every run. A kind not built yet has no plan.
 */

/** Stiffness as the solve takes it: N/mm and N·mm/rad, 0 for none. */
interface PlannedStiffness {
  readonly axial: number
  readonly shear: number
  readonly bending: number
  readonly torsion: number
}

/** What a connector item solves as. */
export type ConnectorPlan =
  | {
      readonly kind: "spring"
      readonly from: readonly FaceId[]
      readonly to: readonly FaceId[]
      readonly centre: Vec3
      /** Axial, then the two shear directions. */
      readonly axes: readonly [Vec3, Vec3, Vec3]
      readonly stiffness: PlannedStiffness
    }
  | {
      readonly kind: "rigid"
      readonly groups: readonly (readonly FaceId[])[]
      readonly centre: Vec3
    }
  | {
      readonly kind: "bolt"
      readonly size: BoltSize
      readonly grade: BoltGrade
      /** One bolt per stack, head side first. */
      readonly stacks: readonly BoltStack[]
    }

export type PlanOf<K extends ConnectorPlan["kind"]> = Extract<ConnectorPlan, { readonly kind: K }>

export interface ConnectorStudy<K extends ConnectorKind> {
  /** The tree's label stem: "Bolt" gives "Bolt-2". */
  readonly label: string
  /** The selectors it joins, in order; the item stores one target per selector. */
  readonly selectors: (c: ConnectorOf<K>) => readonly TargetSelector[]
  /** The tree's short sentence, from where it is: "Bolt M8 8.8 through the 4 holes in the base". */
  readonly short: (c: ConnectorOf<K>, on: string) => string
  /** What it solves as, or why its targets cannot carry it; null for a kind not built yet. */
  readonly plan:
    | ((
        c: ConnectorOf<K>,
        targets: readonly Target[],
        geometry: LoadedGeometry,
      ) => Result.Result<ConnectorPlan, LoadpathError>)
    | null
  /** Why a set connector cannot run in this build though it was set; null when it can. */
  readonly blocked: (c: ConnectorOf<K>) => { readonly message: string; readonly fix: string } | null
}

/** Area-weighted centroid of faces. */
export const centroidOf = (faces: readonly FaceInfo[]): Vec3 => {
  const area = faces.reduce((s, f) => s + f.area, 0)
  const sum = faces.reduce<Vec3>(
    (acc, f) => [
      acc[0] + f.centroid[0] * f.area,
      acc[1] + f.centroid[1] * f.area,
      acc[2] + f.centroid[2] * f.area,
    ],
    [0, 0, 0],
  )
  return area > 0
    ? [sum[0] / area, sum[1] / area, sum[2] / area]
    : (faces[0]?.centroid ?? [0, 0, 0])
}

export const facesOf = (geometry: LoadedGeometry, ids: readonly FaceId[]): FaceInfo[] =>
  ids.flatMap((id) => {
    const f = geometry.faces.get(id)
    return f === undefined ? [] : [f]
  })
