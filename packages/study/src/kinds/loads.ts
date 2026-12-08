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
import type { LoadStudy } from "./types"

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

/** A load command's own entry, typed for its kind. */
export const loadStudyOf = <K extends LoadKind>(kind: K): LoadStudy<K> => LOAD_STUDY[kind]

/**
 * A load command's entry, taking that command. Each entry takes its own kind's command, and
 * `c.kind` picks the entry for `c`, so the widening is safe.
 */
export const loadEntry = (c: LoadAdd): LoadStudy<LoadKind> =>
  LOAD_STUDY[c.kind] as unknown as LoadStudy<LoadKind>

/** Whether a load's faces have the shape its kind needs for `direction`. */
export const loadFits = (
  kind: LoadKind,
  target: Target,
  direction: Direction,
  geometry: LoadedGeometry,
): Result.Result<unknown, ShapeError> => {
  const shape = LOAD_STUDY[kind].shape
  return shape === undefined ? Result.void : shape(target, direction, geometry)
}
