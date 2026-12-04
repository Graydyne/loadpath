import { Schema } from "effect"
import { ItemIdSchema } from "../geometry"
import { SelectorSchema } from "../selector"
import { RESULT_FIELDS, RESULT_SPOTS, type ResultSpot } from "./results"

/* Showing the user something in the app: focus, display settings and selection. */

/** Named spots of a run's results that view.focus can show: the same as every command takes. */
export const VIEW_FOCUS_SPOTS = RESULT_SPOTS
export type ViewFocusSpot = ResultSpot

/** The app's standard views (its View menu and keys 1 to 7) and fit (F). */
export const APP_VIEWS = ["iso", "front", "back", "left", "right", "top", "bottom", "fit"] as const
export type AppView = (typeof APP_VIEWS)[number]

/** The app's colour maps for result plots. */
export const COLORMAPS = ["rainbow", "turbo"] as const

/** What view.focus and selection.set point at: a named spot of the results, an item or faces. */
export const FocusTargetSchema = Schema.Union([
  Schema.Literals(VIEW_FOCUS_SPOTS),
  ItemIdSchema,
  SelectorSchema,
]).annotate({
  description:
    '"weakest": where the part is weakest (the lowest safety factor; the verdict\'s place). "max": the trusted peak stress (the same spot for one material). An item id ("load-1") means its faces; a selector ("hole1", "face.top", {"faces": [...]}, a query) those faces.',
})
export type FocusTarget = typeof FocusTargetSchema.Type

/**
 * Show the user something in the app: a target (its camera eases there unless the user is moving
 * it, and the agent's cursor points there) or a standard view. Changes nothing in the study.
 */
export const ViewFocusSchema = Schema.Struct({
  cmd: Schema.Literal("view.focus"),
  target: Schema.optionalKey(FocusTargetSchema),
  view: Schema.optionalKey(
    Schema.Literals(APP_VIEWS).annotate({
      description:
        'A standard view of the whole part, as the app\'s View menu; "fit" keeps the direction.',
    }),
  ),
}).check(
  Schema.makeFilter(
    (s) =>
      (s.target === undefined) !== (s.view === undefined) ||
      'view.focus takes one of "target" or "view".',
  ),
)

/**
 * The app's display settings view.set changes, as its menus do. Fields left out stay as they are.
 */
export const VIEW_SETTING_FIELDS = {
  plot: Schema.optionalKey(
    Schema.NullOr(Schema.Literals(RESULT_FIELDS)).annotate({
      description: 'The result plot: "vonMises", "displacement", "safetyFactor", or null for none.',
    }),
  ),
  deformed: Schema.optionalKey(
    Schema.Boolean.annotate({ description: "true draws the deformed shape (exaggerated)." }),
  ),
  animate: Schema.optionalKey(
    Schema.Boolean.annotate({
      description: "true loops the deformation; it also turns the deformed shape on.",
    }),
  ),
  meshView: Schema.optionalKey(
    Schema.Boolean.annotate({ description: "true draws the element edges (Show mesh)." }),
  ),
  colormap: Schema.optionalKey(
    Schema.Literals(COLORMAPS).annotate({ description: "The plot's colour map." }),
  ),
  banded: Schema.optionalKey(
    Schema.Boolean.annotate({ description: "true: discrete colour bands, not a smooth contour." }),
  ),
  edges: Schema.optionalKey(
    Schema.Boolean.annotate({ description: "true draws the part's feature edges." }),
  ),
  probes: Schema.optionalKey(
    Schema.Tuple([]).annotate({
      description: "[] clears the probe markers (results.probe with pin: true places them).",
    }),
  ),
  verdictDetails: Schema.optionalKey(
    Schema.Boolean.annotate({ description: "true opens the verdict's checks list." }),
  ),
}

export const ViewSetSchema = Schema.Struct({
  cmd: Schema.Literal("view.set"),
  ...VIEW_SETTING_FIELDS,
}).check(
  Schema.makeFilter(
    (s) =>
      Object.keys(s).some((k) => k !== "cmd") ||
      `view.set needs at least one of ${Object.keys(VIEW_SETTING_FIELDS).join(", ")}.`,
  ),
)

/** Set the user's selection in the app (the faces picked in the viewport). Changes nothing in the study. */
export const SelectionSetSchema = Schema.Struct({
  cmd: Schema.Literal("selection.set"),
  target: FocusTargetSchema,
})

export type ViewFocus = typeof ViewFocusSchema.Type
export type ViewSet = typeof ViewSetSchema.Type
export type SelectionSet = typeof SelectionSetSchema.Type
