import { LOAD_KINDS, SUPPORT_KINDS, type LoadKind, type SupportKind } from "@loadpath/contracts"
import { LOAD_TITLE, SUPPORT_TITLE } from "@loadpath/study"
import type { IconName } from "../components/icon"
import type { QuantityKind } from "./quantity"

/*
 * How each fixture and load kind looks and starts in the UI: one entry per kind, keyed by the
 * contract's kind lists, so adding a kind to contracts fails to compile until it has a title, an
 * icon and a tooltip here. Titles are study's (the report uses the same words); the command bar,
 * the tree's menus and the Properties panels all read this table.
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
}

export const SUPPORT_UI: { readonly [K in SupportKind]: SupportUi } = {
  fixed: {
    title: SUPPORT_TITLE.fixed,
    icon: "fixed",
    tooltip: "Hold the faces still: no movement in any direction.",
  },
  sliding: {
    title: SUPPORT_TITLE.sliding,
    icon: "roller",
    tooltip: "Let the faces slide in their plane; no movement through them.",
  },
  pinned: {
    title: SUPPORT_TITLE.pinned,
    icon: "hinge",
    tooltip: "Pin a cylindrical face: it can turn about its axis only.",
  },
}

const FORCE: QuantityKind = { dimension: "force-or-mass", sign: "positive" }

export const LOAD_UI: { readonly [K in LoadKind]: LoadUi } = {
  force: {
    title: LOAD_TITLE.force,
    icon: "force",
    tooltip: "A force spread over the faces.",
    defaultValue: "500 N",
    quantity: FORCE,
    valueLabel: "Force",
    help: "Total force, spread over the faces. Units like N, kN or lbf; a mass such as 5 kg is taken as its weight.",
  },
  pressure: {
    title: LOAD_TITLE.pressure,
    icon: "pressure",
    tooltip: "A pressure normal to the faces.",
    defaultValue: "1 MPa",
    quantity: { dimension: "pressure", sign: "positive" },
    valueLabel: "Pressure",
    help: "Pressure on the faces, in MPa, kPa, psi, bar…",
  },
  gravity: {
    title: LOAD_TITLE.gravity,
    icon: "gravity",
    tooltip: "The part's own weight.",
    defaultValue: "9.81 m/s^2",
    quantity: { dimension: "acceleration", sign: "positive" },
    valueLabel: "Acceleration",
    help: "Acceleration due to gravity.",
  },
  bearing: {
    title: LOAD_TITLE.bearing,
    icon: "bearing",
    tooltip: "A pin or bolt pushing on a hole.",
    defaultValue: "1 kN",
    quantity: FORCE,
    valueLabel: "Force",
    help: "Total bearing force.",
  },
  remote: {
    title: LOAD_TITLE.remote,
    icon: "remote",
    tooltip: "A force acting at a point off the part.",
    defaultValue: "200 N",
    quantity: FORCE,
    valueLabel: "Force",
    help: "Force at the point.",
  },
}

/** The kinds in the contract's order, with their UI: what menus and pickers iterate. */
export const SUPPORT_KIND_UI = SUPPORT_KINDS.map((kind) => ({ kind, ...SUPPORT_UI[kind] }))
export const LOAD_KIND_UI = LOAD_KINDS.map((kind) => ({ kind, ...LOAD_UI[kind] }))
