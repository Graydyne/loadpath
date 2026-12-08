import type { LoadAdd, LoadKind } from "@loadpath/contracts"
import { BEARING_REQUEST } from "./loads/bearing.ts"
import { CENTRIFUGAL_REQUEST } from "./loads/centrifugal.ts"
import { FORCE_REQUEST } from "./loads/force.ts"
import { GRAVITY_REQUEST } from "./loads/gravity.ts"
import { MASS_REQUEST } from "./loads/mass.ts"
import { PRESSURE_REQUEST } from "./loads/pressure.ts"
import { REMOTE_REQUEST } from "./loads/remote.ts"
import { TEMPERATURE_REQUEST } from "./loads/temperature.ts"
import { TORQUE_REQUEST } from "./loads/torque.ts"
import type { LoadRequest } from "./types.ts"

/** How each load kind becomes solver loads, keyed by the contract's LOAD_KINDS. */
export const LOAD_REQUEST: { readonly [K in LoadKind]: LoadRequest<K> } = {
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

/** A load command's request, taking that command (each entry takes its own kind's). */
export const loadRequestOf = (c: LoadAdd): LoadRequest<LoadKind> =>
  LOAD_REQUEST[c.kind] as unknown as LoadRequest<LoadKind>
