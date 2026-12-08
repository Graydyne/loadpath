import type { IconName } from "../../components/icon"
import type { QuantityKind } from "../quantity"

/*
 * How a fixture or load kind looks and starts in the UI, one file per kind
 * (kinds/supports/<kind>.ts, kinds/loads/<kind>.ts). Only kinds this build applies have one: the
 * tables in item-kinds.tsx are keyed by contracts' AvailableSupportKind and AvailableLoadKind, so
 * a lane that flips a kind to available must add its file here before the web compiles.
 */

export interface SupportUi {
  /** "Fixed Geometry", as the report and the tree name the kind. */
  readonly title: string
  readonly icon: IconName
  /** One sentence on what the fixture does, for the command bar and the panel. */
  readonly tooltip: string
}

export interface LoadUi extends SupportUi {
  /** What a new load of this kind starts at. */
  readonly defaultValue: string
  /** What its value field accepts: the same rules as load.add. */
  readonly quantity: QuantityKind
  /** The value field's label and its help text. */
  readonly valueLabel: string
  readonly help: string
  /** What several of them are called in the bulk editor: "3 forces". */
  readonly noun: { readonly one: string; readonly other: string }
}

export const FORCE_QUANTITY: QuantityKind = { dimension: "force-or-mass", sign: "positive" }
