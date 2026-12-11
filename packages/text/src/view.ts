import {
  type PlacedClip,
  type ResultField,
  type SelectionShown,
  type StressMode,
  type ViewFocused,
  type ViewSettingsSet,
  type DeformScale,
  type FosView,
  type LegendRangeSetting,
  formatNumber,
  formatVector,
  sectionFacing,
  sectionPlace,
  type AppView,
} from "@loadpath/contracts"

/*
 * What view.focus, view.set and selection.set did to the user's screen, in one line each. An
 * agent reads it to know whether the user is now looking where it says; the CLI prints the same.
 */

const seconds = (ms: number): string => `${Math.max(1, Math.round(ms / 1000))} s`

const VIEW_WORDS = {
  iso: "the isometric view",
  front: "the front view",
  back: "the back view",
  left: "the left view",
  right: "the right view",
  top: "the top view",
  bottom: "the bottom view",
  fit: "the whole part, fitted",
  previous: "the view before the last change",
} as const satisfies Record<AppView, string>

export const formatViewFocused = (v: ViewFocused): string => {
  if ("view" in v) {
    const view = VIEW_WORDS[v.view]
    switch (v.camera) {
      case "moved":
        return `The user's camera turned to ${view}.`
      case "held":
        return `The camera stayed where it was: the user moved it ${seconds(v.userMovedMsAgo)} ago. Tell them to switch to ${view} instead of asking again right away.`
      case "no-app":
        return `No Loadpath app is showing this session, so nothing moved on screen.`
    }
  }
  const spot = `${v.place} ${formatVector(v.at)}`
  switch (v.camera) {
    case "moved":
      return `Showing the user ${spot}: their camera moved there and your cursor points at it.`
    case "held":
      return `Your cursor points at ${spot}, but the camera stayed where it was: the user moved it ${seconds(v.userMovedMsAgo)} ago. Tell them where to look instead of asking again right away.`
    case "no-app":
      return `No Loadpath app is showing this session, so nothing moved on screen. The spot is ${spot}.`
  }
}

const PLOT_WORDS = {
  vonMises: "von Mises stress",
  displacement: "displacement",
  safetyFactor: "factor of safety",
  error: "error estimate",
  principalMax: "largest principal stress (P1)",
  principalMin: "smallest principal stress (P3)",
  plasticStrain: "equivalent plastic strain",
  damage: "fatigue damage",
  temperature: "temperature",
  heatFlux: "heat flux",
} as const satisfies Record<ResultField, string>

const FOS_WORDS = {
  contour: "the safety factor as a contour",
  belowTarget: "the safety factor below the target in red",
} as const satisfies Record<FosView, string>

/** "the deformed shape at ×50": a view.set deformed value in words. */
const deformedWords = (d: boolean | DeformScale | undefined): string[] =>
  d === undefined
    ? []
    : d === false
      ? ["the undeformed shape"]
      : d === true
        ? ["the deformed shape"]
        : d === "auto"
          ? ["the deformed shape at the automatic scale"]
          : [`the deformed shape at ×${formatNumber(d)}${d === 1 ? ", true scale" : ""}`]

/** "a legend from 0 to 300": a view.set range in words. */
const rangeWords = (r: LegendRangeSetting): string =>
  r === "auto"
    ? "an automatic legend range"
    : r === "limit"
      ? "a legend ending at yield (or the target)"
      : `a legend${r.min === undefined ? "" : ` from ${formatNumber(r.min)}`}${r.max === undefined ? "" : ` to ${formatNumber(r.max)}`}`

const STRESS_WORDS = {
  averaged: "averaged stress",
  element: "element (unaveraged) stress",
} as const satisfies Record<StressMode, string>

const on = (flag: boolean | undefined, yes: string, no: string): string[] =>
  flag === undefined ? [] : [flag ? yes : no]

/** "a section at z = 10 mm, seen from +Z" (the plane as the session placed it). */
const sectionWords = (c: PlacedClip): string =>
  `a section ${sectionPlace(c)}, seen from ${sectionFacing(c)}`

export const formatViewSet = (v: ViewSettingsSet): string => {
  const s = v.settings
  const parts = [
    ...(s.plot === undefined
      ? []
      : [s.plot === null ? "no result plot" : `the ${PLOT_WORDS[s.plot]} plot`]),
    ...(s.stress === undefined ? [] : [STRESS_WORDS[s.stress]]),
    ...deformedWords(s.deformed),
    ...on(s.undeformed, "the undeformed outline", "no undeformed outline"),
    ...(s.range === undefined ? [] : [rangeWords(s.range)]),
    ...(s.fos === undefined ? [] : [FOS_WORDS[s.fos]]),
    ...(s.isolate === undefined
      ? []
      : [s.isolate === null ? "nothing isolated" : "only the sharp corners in colour"]),
    ...on(s.animate, "the deformation animating", "no animation"),
    ...on(s.meshView, "the mesh", "no mesh"),
    ...on(s.meshQuality, "the mesh quality plot", "no mesh quality plot"),
    ...(s.colormap === undefined ? [] : [`the ${s.colormap} colour map`]),
    ...on(s.banded, "colour bands", "a smooth contour"),
    ...on(s.edges, "feature edges", "no feature edges"),
    ...(s.probes === undefined ? [] : ["no probe markers"]),
    ...on(s.verdictDetails, "the verdict's checks list open", "the verdict's checks list closed"),
    ...(s.clip === undefined
      ? []
      : [s.clip === null ? "the whole part, no section" : sectionWords(s.clip)]),
    ...(s.compare === undefined
      ? []
      : [
          s.compare === null
            ? "one run, no comparison"
            : s.compare === "difference"
              ? "this run minus the previous one"
              : "this run beside the previous one, on one legend and one camera",
        ]),
  ]
  return v.app === "shown"
    ? `The app now shows ${parts.join(", ")}.`
    : `No Loadpath app is showing this session, so nothing changed on screen (asked for ${parts.join(", ")}).`
}

export const formatSelectionShown = (v: SelectionShown): string => {
  const what = `${v.place} (${v.faces.length === 1 ? "1 face" : `${v.faces.length} faces`})`
  return v.app === "shown"
    ? `Selected ${what} in the user's app.`
    : `No Loadpath app is showing this session, so nothing was selected. The target is ${what}.`
}
