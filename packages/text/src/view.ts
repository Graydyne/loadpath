import {
  type SelectionShown,
  type ViewFocused,
  type ViewSettingsSet,
  formatVector,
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
} as const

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
} as const

const on = (flag: boolean | undefined, yes: string, no: string): string[] =>
  flag === undefined ? [] : [flag ? yes : no]

export const formatViewSet = (v: ViewSettingsSet): string => {
  const s = v.settings
  const parts = [
    ...(s.plot === undefined
      ? []
      : [s.plot === null ? "no result plot" : `the ${PLOT_WORDS[s.plot]} plot`]),
    ...on(s.deformed, "the deformed shape", "the undeformed shape"),
    ...on(s.animate, "the deformation animating", "no animation"),
    ...on(s.meshView, "the mesh", "no mesh"),
    ...(s.colormap === undefined ? [] : [`the ${s.colormap} colour map`]),
    ...on(s.banded, "colour bands", "a smooth contour"),
    ...on(s.edges, "feature edges", "no feature edges"),
    ...(s.probes === undefined ? [] : ["no probe markers"]),
    ...on(s.verdictDetails, "the verdict's checks list open", "the verdict's checks list closed"),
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
