import type { LoadKind, LoadOf } from "@loadpath/contracts"
import type { LoadItem } from "@loadpath/study"
import { BEARING_REQUEST } from "./loads/bearing.ts"
import { CENTRIFUGAL_REQUEST } from "./loads/centrifugal.ts"
import { FORCE_REQUEST } from "./loads/force.ts"
import { GRAVITY_REQUEST } from "./loads/gravity.ts"
import { MASS_REQUEST } from "./loads/mass.ts"
import { PRESSURE_REQUEST } from "./loads/pressure.ts"
import { REMOTE_REQUEST } from "./loads/remote.ts"
import { TEMPERATURE_REQUEST } from "./loads/temperature.ts"
import { TORQUE_REQUEST } from "./loads/torque.ts"
import type { ItemMesh, LoadRequest } from "./types.ts"

/** How each load kind becomes solver loads, keyed by the contract's LOAD_KINDS. */
const LOAD_REQUEST: { readonly [K in LoadKind]: LoadRequest<K> } = {
  force: FORCE_REQUEST,
  pressure: PRESSURE_REQUEST,
  gravity: GRAVITY_REQUEST,
  bearing: BEARING_REQUEST,
  remote: REMOTE_REQUEST,
  torque: TORQUE_REQUEST,
  centrifugal: CENTRIFUGAL_REQUEST,
  mass: MASS_REQUEST,
  temperature: TEMPERATURE_REQUEST,
}

/** A load command's solver loads, by its own kind's entry. */
export const requestLoad = <K extends LoadKind>(
  c: LoadOf<K> & { readonly kind: K },
  item: LoadItem,
  at: ItemMesh,
): ReturnType<LoadRequest<K>> => {
  const request: LoadRequest<K> = LOAD_REQUEST[c.kind]
  return request(c, item, at)
}
