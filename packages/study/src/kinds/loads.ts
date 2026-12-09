import type { Direction, LoadAdd, LoadKind } from "@loadpath/contracts"
import { Result } from "effect"
import type { LoadedGeometry } from "../features"
import type { Target } from "../model"
import type { ShapeError } from "../support-geometry"
import { BEARING_STUDY } from "./loads/bearing"
import { CENTRIFUGAL_STUDY } from "./loads/centrifugal"
import { FORCE_STUDY } from "./loads/force"
import { GRAVITY_STUDY } from "./loads/gravity"
import { MASS_STUDY } from "./loads/mass"
import { PRESSURE_STUDY } from "./loads/pressure"
import { REMOTE_STUDY } from "./loads/remote"
import { TEMPERATURE_STUDY } from "./loads/temperature"
import { TORQUE_STUDY } from "./loads/torque"
import type { LoadFit, LoadStudy } from "./types"

/** What each load kind means to the study, keyed by the contract's LOAD_KINDS. */
export const LOAD_STUDY: { readonly [K in LoadKind]: LoadStudy<K> } = {
  force: FORCE_STUDY,
  pressure: PRESSURE_STUDY,
  gravity: GRAVITY_STUDY,
  bearing: BEARING_STUDY,
  remote: REMOTE_STUDY,
  torque: TORQUE_STUDY,
  centrifugal: CENTRIFUGAL_STUDY,
  mass: MASS_STUDY,
  temperature: TEMPERATURE_STUDY,
}

/** A load command's entry, taking that command: `c.kind` picks the entry for `c`. */
export const loadEntry = <K extends LoadKind>(c: LoadAdd & { readonly kind: K }): LoadStudy<K> =>
  LOAD_STUDY[c.kind]

/**
 * Whether a load's faces have the shape its kind needs for `direction`, and the direction it
 * acts along there: `direction` itself unless the kind turns it (a bearing's, square to its holes).
 */
export const loadFits = (
  kind: LoadKind,
  target: Target,
  direction: Direction,
  geometry: LoadedGeometry,
): Result.Result<LoadFit, ShapeError> => {
  const shape = LOAD_STUDY[kind].shape
  return shape === undefined
    ? Result.succeed({ direction, turned: 0 })
    : shape(target, direction, geometry)
}
