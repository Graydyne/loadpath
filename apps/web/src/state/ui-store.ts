import type { RunRow } from "../lib/tree-status"
import type { ProbeAnchor } from "../lib/probe"
import { create } from "zustand"
import { persist } from "zustand/middleware"
import type { ColormapName } from "@loadpath/viewport"
import type { Plot } from "../lib/plot"
import { editorPick, type Token } from "../lib/selection"
import type { FaceId, Vec3 } from "../protocol"
import type { GoverningPoint, ViewSettings } from "@loadpath/contracts"
import { IDLE_MODE, type Editor, type Mode } from "./editor"
import { useSession } from "./session-store"

/**
 * UI-only state: what is open, selected, hovered and how results are drawn.
 * Study state lives in the session (see session-store.ts), never here. Changes go through the
 * named actions below; there is no public patch, so no caller can open an editor while probing.
 */

export type { Editor, Mode, Plot }
export type StandardView = "front" | "back" | "left" | "right" | "top" | "bottom" | "iso"

/** Who is previewing faces: a hovered tree row, a hovered chip or suggestion, a typed query. */
export type PreviewSource = "tree" | "combo" | "query"

/** One source's previewed faces. The newest source present is the one drawn. */
export interface FacePreview {
  readonly source: PreviewSource
  readonly faces: readonly FaceId[]
}

/** The faces the viewport previews: the newest source's. */
export const previewFacesOf = (s: {
  readonly preview: readonly FacePreview[]
}): readonly FaceId[] => s.preview[s.preview.length - 1]?.faces ?? []

/** A probe is a place on the result mesh; its value is read from the active plot (lib/probe). */
export type Probe = ProbeAnchor

/** Popovers, dialogs and docks that open and close on their own, by their state field. */
const OVERLAY = {
  palette: "paletteOpen",
  problems: "problemsOpen",
  /** The "Connect an agent" help dialog. */
  connectAgent: "connectAgentOpen",
  /** The activity feed above its pill. */
  activity: "activityOpen",
  /** The verdict card's checks, singular spots and setup. */
  verdict: "verdictOpen",
} as const
export type Overlay = keyof typeof OVERLAY

/** Display switches that only flip. */
export type DisplayFlag = "banded" | "meshView" | "edges" | "treeCollapsed"

/** How a result's shape is drawn. Animating loops the deformation, so it is deformed too. */
export type Deformation = "undeformed" | "deformed" | "animating"

/** An agent's view.set names the deformation with two fields; read them as one of the three. */
export function deformationAfter(
  current: Deformation,
  v: { readonly deformed?: boolean; readonly animate?: boolean },
): Deformation {
  if (v.animate === true) return "animating"
  if (v.deformed === false) return "undeformed"
  if (v.deformed === true || (v.animate === false && current === "animating")) return "deformed"
  return current
}

interface UiData {
  theme: "dark" | "light"
  mode: Mode
  /** Faces picked in the viewport (preselection, or the open PropertiesPanel's selection box). */
  selection: FaceId[]
  /** Contents of the open PropertiesPanel's selection box. Viewport clicks edit it. */
  pick: Token[]
  hoverFace: FaceId | null
  /** Faces previewed in the viewport, oldest source first; read with `previewFacesOf`. */
  preview: readonly FacePreview[]
  plot: Plot | null
  colormap: ColormapName
  banded: boolean
  deformation: Deformation
  trueScale: boolean
  meshView: boolean
  edges: boolean
  probes: Probe[]
  paletteOpen: boolean
  problemsOpen: boolean
  connectAgentOpen: boolean
  activityOpen: boolean
  verdictOpen: boolean
  /** The "Open part" path dialog (browser only: a page cannot read a file's path). Null = closed. */
  openPart: { readonly path: string } | null
  /** The study tree is folded to its title (persists). */
  treeCollapsed: boolean
  /** Tree rows whose run work finished and that the user has not looked at yet (a check icon). */
  unseenDone: readonly RunRow[]
  viewRequest: { view: StandardView | "fit"; seq: number }
  /** Where the camera eases next, and the faces there: "Show weakest spot" or an agent's view.focus. */
  focusRequest: { at: Vec3; seq: number } | null
  /** When the user last moved the camera (ms since epoch); 0 if never. Agents leave it alone a while. */
  cameraTouchedAt: number
  /** Bumped to point at the setup guide (the Run button's problems, when the guide is showing). */
  guideFlash: number
}

interface UiActions {
  setTheme: (theme: "dark" | "light") => void
  setOpen: (overlay: Overlay, open: boolean) => void
  toggle: (flag: DisplayFlag) => void
  /** Deformed on or off; off also stops an animation. */
  toggleDeformed: () => void
  /** Animate loops the deformed shape; stopping it leaves the shape deformed. */
  toggleAnimate: () => void
  toggleColormap: () => void
  /** Show a result plot; an open editor closes, since a plot replaces the setup view. */
  showPlot: (plot: Plot) => void
  hidePlot: () => void
  /** Draw element edges, on a plot (stress unless one is showing). */
  showMesh: (on: boolean) => void
  /** A run finished: show its stress plot, drop probes of the old result, mark its rows new. */
  showNewResult: () => void
  /** Start from the stress plot with nothing open: the agent demo's clean slate. */
  resetResultView: () => void
  /** Edit an item or setting. Editing an existing item starts from its target unless `pick` is given. */
  openEditor: (e: Editor, pick?: Token[]) => void
  closeEditor: () => void
  toggleProbing: () => void
  stopProbing: () => void
  addProbe: (p: Probe) => void
  clearProbes: () => void
  setPick: (pick: Token[]) => void
  setSelection: (faces: readonly FaceId[]) => void
  toggleFace: (f: FaceId, additive: boolean) => void
  setHoverFace: (f: FaceId | null) => void
  /** Show `faces` as `source`'s preview, newest of all; null (or none) takes it back. */
  setPreview: (source: PreviewSource, faces: readonly FaceId[] | null) => void
  markSeen: (row: RunRow) => void
  /** Ask for the part's path (null closes the dialog). */
  askPartPath: (fileName: string | null) => void
  requestView: (view: StandardView | "fit") => void
  focusAt: (at: Vec3) => void
  /** The verdict's "Show weakest spot": the factor of safety plot, eased to the governing point. */
  showWeakestSpot: (weakest: GoverningPoint) => void
  /** The user started moving the camera (orbit, pan, zoom). */
  touchCamera: () => void
  /** Draw the results as view.set asks; fields left out stay. Animating turns Deformed on. */
  applyView: (view: ViewSettings) => void
  flashGuide: () => void
}

export type UiState = UiData & UiActions
/** A gallery or test seed: plain state, no actions. */
export type UiSeed = Partial<UiData>

let probeSeq = 0
export const nextProbeId = () => ++probeSeq

/** Leaves an editor without touching probing. */
const leaveEditor = (mode: Mode): Mode => (mode.kind === "editing" ? IDLE_MODE : mode)

export const useUi = create<UiState>()(
  persist(
    (set, get) => ({
      theme: "dark",
      mode: IDLE_MODE,
      selection: [],
      pick: [],
      hoverFace: null,
      preview: [],
      // Results open on the stress plot; the tree's Hide sets null.
      plot: "vonMises",
      colormap: "rainbow",
      banded: false,
      deformation: "deformed",
      trueScale: false,
      meshView: false,
      edges: true,
      probes: [],
      paletteOpen: false,
      problemsOpen: false,
      connectAgentOpen: false,
      activityOpen: false,
      verdictOpen: false,
      openPart: null,
      treeCollapsed: false,
      unseenDone: [],
      viewRequest: { view: "iso", seq: 0 },
      focusRequest: null,
      cameraTouchedAt: 0,
      guideFlash: 0,

      setTheme: (theme) => set({ theme }),
      setOpen: (overlay, open) => set({ [OVERLAY[overlay]]: open }),
      toggle: (flag) => set({ [flag]: !get()[flag] }),
      toggleDeformed: () =>
        set({ deformation: get().deformation === "undeformed" ? "deformed" : "undeformed" }),
      toggleAnimate: () =>
        set({ deformation: get().deformation === "animating" ? "deformed" : "animating" }),
      toggleColormap: () => set({ colormap: get().colormap === "turbo" ? "rainbow" : "turbo" }),
      showPlot: (plot) => set({ plot, mode: leaveEditor(get().mode) }),
      hidePlot: () => set({ plot: null }),
      showMesh: (on) => set({ meshView: on, plot: get().plot ?? "vonMises" }),
      showNewResult: () =>
        set({
          plot: get().plot ?? "vonMises",
          probes: [],
          mode: leaveEditor(get().mode),
          unseenDone: ["mesh", "results"],
        }),
      resetResultView: () => set({ plot: "vonMises", probes: [], mode: leaveEditor(get().mode) }),
      openEditor: (editor, pick) =>
        set({
          mode: { kind: "editing", editor },
          pick: pick ?? editorPick(editor, useSession.getState().snapshot),
          selection: [],
        }),
      closeEditor: () =>
        set({ mode: leaveEditor(get().mode), pick: [], selection: [], preview: [] }),
      toggleProbing: () =>
        set({ mode: get().mode.kind === "probing" ? IDLE_MODE : { kind: "probing" } }),
      stopProbing: () => set({ mode: get().mode.kind === "probing" ? IDLE_MODE : get().mode }),
      addProbe: (p) => set({ probes: [...get().probes, p] }),
      clearProbes: () => set({ probes: [] }),
      setPick: (pick) => set({ pick }),
      setSelection: (faces) => set({ selection: [...faces] }),
      toggleFace: (f, additive) => {
        const sel = get().selection
        const has = sel.includes(f)
        if (additive) set({ selection: has ? sel.filter((x) => x !== f) : [...sel, f] })
        else set({ selection: has && sel.length === 1 ? [] : [f] })
      },
      setHoverFace: (hoverFace) => {
        if (get().hoverFace !== hoverFace) set({ hoverFace })
      },
      setPreview: (source, faces) => {
        const others = get().preview.filter((p) => p.source !== source)
        set({
          preview: faces === null || faces.length === 0 ? others : [...others, { source, faces }],
        })
      },
      markSeen: (row) => {
        const unseen = get().unseenDone
        if (unseen.includes(row)) set({ unseenDone: unseen.filter((r) => r !== row) })
      },
      askPartPath: (fileName) => set({ openPart: fileName === null ? null : { path: fileName } }),
      requestView: (view) => set({ viewRequest: { view, seq: get().viewRequest.seq + 1 } }),
      flashGuide: () => set({ guideFlash: get().guideFlash + 1 }),
      focusAt: (at) => set({ focusRequest: { at, seq: (get().focusRequest?.seq ?? 0) + 1 } }),
      showWeakestSpot: (weakest) => {
        get().showPlot("safetyFactor")
        get().focusAt(weakest.at)
      },
      touchCamera: () => set({ cameraTouchedAt: Date.now() }),
      applyView: (v) => {
        if (v.plot === null) get().hidePlot()
        else if (v.plot !== undefined) get().showPlot(v.plot)
        if (v.meshView !== undefined) get().showMesh(v.meshView)
        if (v.probes !== undefined) get().clearProbes()
        if (v.verdictDetails !== undefined) get().setOpen("verdict", v.verdictDetails)
        set({
          ...(v.banded === undefined ? {} : { banded: v.banded }),
          ...(v.edges === undefined ? {} : { edges: v.edges }),
          ...(v.colormap === undefined ? {} : { colormap: v.colormap }),
          deformation: deformationAfter(get().deformation, v),
        })
      },
    }),
    {
      name: "loadpath.ui",
      version: 3,
      partialize: (s) => ({
        theme: s.theme,
        colormap: s.colormap,
        banded: s.banded,
        treeCollapsed: s.treeCollapsed,
        edges: s.edges,
      }),
    },
  ),
)

// The session's news the UI follows: a finished run shows its result, a new part is framed.
useSession.subscribe((s, prev) => {
  if (s.run !== prev.run && s.run.state === "done") useUi.getState().showNewResult()
  if (s.geometry !== prev.geometry && s.geometry !== null) useUi.getState().requestView("fit")
})
