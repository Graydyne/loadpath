import { type LoadKind, type LoadOf, type LoadpathError, loadpathError } from "@loadpath/contracts"
import type { VolumeMesh } from "@loadpath/mesher-gmsh"
import type { Load, Support } from "@loadpath/solver-calculix"
import {
  type Item,
  type LoadedGeometry,
  type LoadItem,
  type SupportItem,
  itemRefusal,
} from "@loadpath/study"
import { Result } from "effect"

/*
 * How each load and fixture kind becomes solver items, one file per kind
 * (request/loads/<kind>.ts, request/supports/<kind>.ts). request.ts asks these tables and never
 * names a kind (test/no-kind-switch.test.ts).
 */

/** The part and the mesh as an item sees them (a patch target's host face is the patch alone). */
export interface ItemMesh {
  readonly geometry: LoadedGeometry
  readonly mesh: VolumeMesh
}

export type SupportRequest = (
  item: SupportItem,
  at: ItemMesh,
) => Result.Result<Support[], LoadpathError>

export type LoadRequest<K extends LoadKind> = (
  c: LoadOf<K>,
  item: LoadItem,
  at: ItemMesh,
) => Result.Result<Load[], LoadpathError>

/**
 * A kind this build cannot solve yet. study.run refuses such an item before meshing (its
 * study.check error), so this answers only a caller that skipped the check.
 */
export const notBuilt = (item: Item): Result.Result<never, LoadpathError> =>
  Result.fail(
    itemRefusal(item) ??
      loadpathError(
        "KindNotAvailable",
        "This build cannot solve this item yet.",
        "Update Loadpath.",
      ),
  )
