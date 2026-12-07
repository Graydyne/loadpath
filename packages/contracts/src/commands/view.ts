import { Schema } from "effect"
import { ItemIdSchema } from "../geometry"
import { SelectorSchema } from "../selector"
import {
  COMPARE_MODES,
  ClipSchema,
  PlacedClipSchema,
  RESULT_FIELDS,
  RESULT_SPOTS,
  STRESS_MODES,
  type ResultSpot,
  DeformScaleSchema,
  FOS_TEXT,
  FOS_VIEWS,
  ISOLATE_TARGETS,
  ISOLATE_TEXT,
  LegendRangeSchema,
  RANGE_TEXT,
} from "./results"

/* Showing the user something in the app: focus, display settings and selection. */

/** Named spots of a run's results that view.focus can show: the same as every command takes. */
export const VIEW_FOCUS_SPOTS = RESULT_SPOTS
export type ViewFocusSpot = ResultSpot

/**
 * The app's standard views (its View menu and keys 1 to 7), fit (F) and "previous": back to the
 * view before the last change, as SolidWorks' Previous View (the app keeps the last ten).
 */
export const APP_VIEWS = [
  "iso",
  "front",
  "back",
  "left",
  "right",
  "top",
  "bottom",
  "fit",
  "previous",
] as const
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
        'A standard view of the whole part, as the app\'s View menu; "fit" keeps the direction; "previous" goes back to the view before the last change.',
    }),
  ),
  look: Schema.optionalKey(
    Schema.Literal("normal").annotate({
      description:
        "With a target: look straight at its faces (Normal To; a hole along its axis). Sent again for the same faces, it turns to the other side.",
    }),
  ),
}).check(
  Schema.makeFilter(
    (s) =>
      (s.target === undefined) !== (s.view === undefined) ||
      'view.focus takes one of "target" or "view".',
  ),
  Schema.makeFilter(
    (s) =>
      s.look === undefined ||
      s.target !== undefined ||
      'view.focus "look" needs a "target": the faces to look straight at.',
  ),
)

/**
 * The app's display settings view.set changes, as its menus do. Fields left out stay as they are.
 */
export const VIEW_SETTING_FIELDS = {
  plot: Schema.optionalKey(
    Schema.NullOr(Schema.Literals(RESULT_FIELDS)).annotate({
      description: 'The result plot; "error": where the mesh is too coarse; null: none.',
    }),
  ),
  stress: Schema.optionalKey(
    Schema.Literals(STRESS_MODES).annotate({
      description: 'von Mises as "averaged" nodal values or "element" (unaveraged) values.',
    }),
  ),
  deformed: Schema.optionalKey(
    Schema.Union([Schema.Boolean, DeformScaleSchema]).annotate({
      description:
        'The deformed shape: true at its current scale, "auto", or a factor (1 = true scale); false: undeformed.',
    }),
  ),
  undeformed: Schema.optionalKey(
    Schema.Boolean.annotate({ description: "true outlines the undeformed shape over it." }),
  ),
  range: Schema.optionalKey(
    LegendRangeSchema.annotate({ description: `${RANGE_TEXT} Kept per plot.` }),
  ),
  fos: Schema.optionalKey(Schema.Literals(FOS_VIEWS).annotate({ description: FOS_TEXT })),
  isolate: Schema.optionalKey(
    Schema.NullOr(Schema.Literals(ISOLATE_TARGETS)).annotate({
      description: `${ISOLATE_TEXT} null: off.`,
    }),
  ),
  animate: Schema.optionalKey(
    Schema.Boolean.annotate({
      description: "true loops the deformation; it also turns the deformed shape on.",
    }),
  ),
  meshView: Schema.optionalKey(
    Schema.Boolean.annotate({ description: "true draws the element edges (Show mesh)." }),
  ),
  meshQuality: Schema.optionalKey(
    Schema.Boolean.annotate({
      description: "true colours the mesh by element quality (mesh.generate makes it).",
    }),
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
  clip: Schema.optionalKey(
    Schema.NullOr(ClipSchema).annotate({
      description:
        'A section view, the cut face filled from the volume field: {"normal": "+Z", "at": 10} cuts across Z at z = 10 mm; {"through": "weakest", "normal": "+Y"} through the weakest spot; {"through": "face.top"} in that face\'s plane; null removes it.',
    }),
  ),
  compare: Schema.optionalKey(
    Schema.NullOr(Schema.Literals(COMPARE_MODES)).annotate({
      description:
        'Compare with the previous run: "side-by-side" or "difference" (same mesh only); null ends it. Plot settings stay editable.',
    }),
  ),
}

/**
 * The settings as the app is sent them: a section with its plane worked out (a spot or a face
 * becomes the point it passes through), so every app cuts at the same place.
 */
export const VIEW_SHOWN_FIELDS = {
  ...VIEW_SETTING_FIELDS,
  clip: Schema.optionalKey(Schema.NullOr(PlacedClipSchema)),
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
