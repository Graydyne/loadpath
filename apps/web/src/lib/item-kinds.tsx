import {
  AVAILABLE_LOAD_KINDS,
  AVAILABLE_SUPPORT_KINDS,
  type AvailableLoadKind,
  type AvailableSupportKind,
  LOAD_KIND,
  type LoadKind,
  SUPPORT_KIND,
  type SupportKind,
  THERMAL_KINDS,
  type ThermalKind,
  isAvailable,
} from "@loadpath/contracts"
import { LOAD_TITLE, SUPPORT_TITLE } from "@loadpath/study"
import { BEARING_UI } from "./kinds/loads/bearing"
import { FORCE_UI } from "./kinds/loads/force"
import { GRAVITY_UI } from "./kinds/loads/gravity"
import { PRESSURE_UI } from "./kinds/loads/pressure"
import { REMOTE_UI } from "./kinds/loads/remote"
import { TEMPERATURE_UI } from "./kinds/loads/temperature"
import { FIXED_UI } from "./kinds/supports/fixed"
import { PINNED_UI } from "./kinds/supports/pinned"
import { SLIDING_UI } from "./kinds/supports/sliding"
import { THERMAL_UI } from "./kinds/thermals"
import {
  FORCE_QUANTITY,
  type LoadEditor,
  type LoadUi,
  type SupportEditor,
  type SupportUi,
} from "./kinds/types"

export type { LoadEditor, LoadUi, SupportEditor, SupportUi } from "./kinds/types"
export { THERMAL_UI } from "./kinds/thermals"
export type { ThermalEditor, ThermalUi } from "./kinds/thermals"

/*
 * How each fixture and load kind this build applies looks and starts in the UI, one file per kind
 * in kinds/. Keyed by the contract's available kinds, so flipping a kind to available fails to
 * compile until it has a title, an icon and a tooltip here. Titles are study's (the report uses
 * the same words); the command bar, the tree's menus and the Properties panels all read this.
 */

export const SUPPORT_UI: { readonly [K in AvailableSupportKind]: SupportEditor } = {
  fixed: FIXED_UI,
  sliding: SLIDING_UI,
  pinned: PINNED_UI,
}

export const LOAD_UI: { readonly [K in AvailableLoadKind]: LoadEditor<K> } = {
  force: FORCE_UI,
  pressure: PRESSURE_UI,
  gravity: GRAVITY_UI,
  bearing: BEARING_UI,
  remote: REMOTE_UI,
  temperature: TEMPERATURE_UI,
}

/**
 * An item's UI by its stored kind. A study a newer build wrote can hold a kind this build cannot
 * apply; the tree still names it (study.check refuses to run it).
 */
export const supportUi = (kind: SupportKind): SupportUi =>
  isAvailable(kind, SUPPORT_KIND)
    ? SUPPORT_UI[kind]
    : { title: SUPPORT_TITLE[kind], icon: "fixed", tooltip: SUPPORT_KIND[kind].when }

export const loadUi = (kind: LoadKind): LoadUi =>
  isAvailable(kind, LOAD_KIND)
    ? LOAD_UI[kind]
    : {
        title: LOAD_TITLE[kind],
        icon: "force",
        tooltip: LOAD_KIND[kind].when,
        defaultValue: "",
        quantity: FORCE_QUANTITY,
        valueLabel: "Value",
        help: LOAD_KIND[kind].when,
        noun: { one: "load", other: "loads" },
      }

/** The kinds this build applies, in the contract's order, with their UI: what menus iterate. */
export const SUPPORT_KIND_UI = AVAILABLE_SUPPORT_KINDS.map((kind) => ({
  kind,
  ...SUPPORT_UI[kind],
}))
export const LOAD_KIND_UI: readonly ({ readonly kind: AvailableLoadKind } & LoadUi)[] =
  AVAILABLE_LOAD_KINDS.map((kind) => ({ kind, ...LOAD_UI[kind] }))

/** The heat boundaries, in the contract's order, with their UI: the Thermal Loads menu. */
export const THERMAL_KIND_UI: readonly ({ readonly kind: ThermalKind } & ThermalEditorOf)[] =
  THERMAL_KINDS.map((kind) => ({ kind, ...THERMAL_UI[kind] }))

type ThermalEditorOf = (typeof THERMAL_UI)[ThermalKind]
