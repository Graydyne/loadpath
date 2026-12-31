import type { RunRow } from "../lib/tree-status"
import type { ProbeAnchor } from "../lib/probe"
import type { SectionProbe } from "../lib/section-probe"
import { create } from "zustand"
import { persist } from "zustand/middleware"
import type { UserColormap } from "@loadpath/viewport"
import { type Draft, draftKey } from "../lib/draft-preview"
import { editorPatch, editorPick, facesToTokens, type Token } from "../lib/selection"
import type { PatchEdit } from "../lib/patch"
import type { FaceId, Vec3 } from "../protocol"
import type {
  AnalysisType,
  CompareMode,
  DeformScale,
  FosView,
  LegendRangeSetting,
  PlacedClip,
  FreeMotion,
  GoverningPoint,
  ResultField,
  StressMode,
  ViewSettings,
} from "@loadpath/contracts"
import { referenceTokens } from "../lib/direction"
import { facingAxis, viewLook } from "../lib/view-look"
import { IDLE_MODE, type Editor, type Mode, type Reference } from "./editor"
import { useSession } from "./session-store"
import { DEFAULT_NAV_PRESET, navPresetOf, type NavPresetId } from "../lib/navigation"
import { onlyRow, type TreeSelection } from "../lib/tree-selection"
import type { HintGesture } from "../lib/mode-hints"
import { rememberRecent } from "../lib/palette-search"
import { ANALYSIS_UI, hasPlot } from "../lib/analysis-kinds"

/**
 * UI-only state: what is open, selected, hovered and how results are drawn.
 * Study state lives in the session (see session-store.ts), never here. Changes go through the
 * named actions below; there is no public patch, so no caller can open an editor while probing.
 */

/** The result plot the user picked; the stress switch picks how von Mises is drawn. */
export type Plot = ResultField
export type { Editor, Mode }
export type StandardView = "front" | "back" | "left" | "right" | "top" | "bottom" | "iso"

/**
 * A camera move that is not a standard view (`viewRequest`) or a spot (`focusRequest`), in model
 * coordinates: Normal To (`normal` null: square up to the nearest standard view), framing some
 * faces (Zoom to Selection), or back to the previous view.
 */
export type ViewAsk =
  | {
      readonly kind: "normal"
      readonly normal: readonly [number, number, number] | null
      readonly at: Vec3 | null
    }
  | { readonly kind: "frame"; readonly at: Vec3; readonly radius: number }
  | { readonly kind: "previous" }

/** A proposed change on the part: its item, when it has one, and its faces. */
interface PointedChange {
  readonly item: string | null
  readonly faces: readonly FaceId[]
}

/** Who is previewing faces: a hovered tree row, chip or suggestion, a typed query, an open panel. */
type PreviewSource = "tree" | "combo" | "query" | "failure" | "panel"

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
type Probe = ProbeAnchor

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
  /** The results table (results.list). */
  list: "listOpen",
  /** The "Copy study" dialog (study.copy). */
  copyStudy: "copyStudyOpen",
  /** The review notes in the right dock (markup.list). */
  notes: "notesOpen",
  /** The view dock's standard views menu (Space, as SolidWorks opens view orientation). */
  views: "viewsOpen",
  /** The keyboard shortcuts sheet (`?`). */
  shortcuts: "shortcutsOpen",
  /** Settings: the company standards file. */
  settings: "settingsOpen",
} as const
type Overlay = keyof typeof OVERLAY

/** Display switches that only flip. */
type DisplayFlag =
  | "banded"
  | "meshView"
  | "edges"
  | "treeCollapsed"
  | "treeOpenCompact"
  | "zoomAboutCentre"
  | "undeformed"
  | "isolate"

/** How a result's shape is drawn. Animating loops the deformation, so it is deformed too. */
export type Deformation = "undeformed" | "deformed" | "animating"

/** Choosing a scale shows the deformed shape; an animation keeps running at the new scale. */
const deformedNow = (s: { readonly deformation: Deformation }): Deformation =>
  s.deformation === "undeformed" ? "deformed" : s.deformation

/** An agent's view.set names the deformation with two fields; read them as one of the three. */
function deformationAfter(
  current: Deformation,
  v: { readonly deformed?: boolean | DeformScale; readonly animate?: boolean },
): Deformation {
  if (v.animate === true) return "animating"
  if (v.deformed === false) return "undeformed"
  if (v.deformed !== undefined || (v.animate === false && current === "animating"))
    return "deformed"
  return current
}

/** The app's own: the same whichever tab is shown. */
interface AppFields {
  theme: "dark" | "light"
  /** Which CAD program's mouse navigation the view follows (persists). */
  navPreset: NavPresetId
  /** The wheel zooms about the middle of the view, not the pointer (persists). */
  zoomAboutCentre: boolean
  viewsOpen: boolean
  plot: Plot | null
  /** How von Mises is drawn: averaged nodal values (every reported number) or element values. */
  stress: StressMode
  colormap: UserColormap
  banded: boolean
  deformation: Deformation
  /** How far the deformed shape is drawn: the automatic factor, or a set one (1 = true scale). */
  deformScale: DeformScale
  /** The undeformed shape's outline is drawn over the deformed one. */
  undeformed: boolean
  /** Each plot's legend range; a plot not listed is automatic. */
  ranges: Partial<Record<Plot, LegendRangeSetting>>
  /** The safety factor as a contour, or split at the target into below and meets. */
  fos: FosView
  /** Everything but the excluded singular regions is dimmed. */
  isolate: boolean
  meshView: boolean
  edges: boolean
  /** The results table (results.list) is open. */
  listOpen: boolean
  /** The "Copy study" dialog is open. */
  copyStudyOpen: boolean
  /** The review notes are open in the right dock. */
  notesOpen: boolean
  paletteOpen: boolean
  shortcutsOpen: boolean
  settingsOpen: boolean
  problemsOpen: boolean
  connectAgentOpen: boolean
  activityOpen: boolean
  verdictOpen: boolean
  /** The "Open part" path dialog (browser only: a page cannot read a file's path). Null = closed. */
  openPart: { readonly path: string } | null
  /** The study tree is folded to its title (persists). */
  treeCollapsed: boolean
  /** The tree in a compact window (lib/compact): folded until opened, and not remembered. */
  treeOpenCompact: boolean
  viewRequest: { view: StandardView | "fit"; seq: number }
  /** Where the camera eases next, and the faces there: "Show weakest spot" or an agent's view.focus. */
  focusRequest: { at: Vec3; seq: number } | null
  /** Normal To, Zoom to Selection or Previous View, newest last (CameraRig carries it out). */
  viewAsk: { readonly ask: ViewAsk; readonly seq: number } | null
  /** When the user last moved the camera (ms since epoch); 0 if never. Agents leave it alone a while. */
  cameraTouchedAt: number
  /** Bumped to point at the setup guide (the Run button's problems, when the guide is showing). */
  guideFlash: number
  /** Ids of the commands last run from the palette, newest first (persists; lib/palette-search). */
  recentCommands: readonly string[]
  /** A tree row to select and bring into view (an agent selected its item), newest last. */
  rowRequest: { readonly id: string; readonly seq: number } | null
}

/** How the shown tab's results are looked at: put away with the tab, and back with it. */
export interface TabFields {
  probes: Probe[]
  /** Probes on a section's cut face, inside the part (lib/section-probe). */
  sectionProbes: SectionProbe[]
  /** The section view: the plane that cuts the part open (removed side faces away), or none. */
  clip: PlacedClip | null
  /** The last run beside the run before it (one scale, one camera), this run minus it, or neither. */
  compare: CompareMode | null
  /** The rejected or dropped proposal the person has read and closed (its id). */
  dismissedProposal: string | null
}

/** What is picked, pointed at or being edited in the shown study: dropped when it is left. */
interface StudyFields {
  mode: Mode
  /** Faces picked in the viewport (preselection, or the open PropertiesPanel's selection box). */
  selection: FaceId[]
  /** The study tree's selected rows: one, a Shift range, or ⌘-picked items (lib/tree-selection). */
  treeSelection: TreeSelection | null
  /** Contents of the open PropertiesPanel's selection box. Viewport clicks edit it. */
  pick: Token[]
  hoverFace: FaceId | null
  /** The faces of the body whose tree row is hovered: the view outlines that body. */
  outline: readonly FaceId[]
  /** Faces previewed in the viewport, oldest source first; read with `previewFacesOf`. */
  preview: readonly FacePreview[]
  /** The mesh mesh.generate made, coloured by element quality, in place of any result. */
  meshQuality: boolean
  /** Tree rows whose run work finished and that the user has not looked at yet (a check icon). */
  unseenDone: readonly RunRow[]
  /** The proposal whose Reject is asking for the optional reason (its id). */
  rejecting: string | null
  /** The proposed change a person points at in the list: drawn solid, its faces lit; null for none. */
  pointed: PointedChange | null
  /** The free motions of a hovered or focused under-held problem, drawn on the part; null for none. */
  motions: readonly FreeMotion[] | null
  /** A gesture in progress that the hint line speaks to (lib/mode-hints); null for none. */
  gesture: HintGesture | null
}

/** A field goes in one of the three, so a new one says what becomes of it on another tab. */
type UiData = AppFields & TabFields & StudyFields

interface UiActions {
  setTheme: (theme: "dark" | "light") => void
  setNavPreset: (preset: NavPresetId) => void
  setOpen: (overlay: Overlay, open: boolean) => void
  toggle: (flag: DisplayFlag) => void
  /** Deformed on or off; off also stops an animation. */
  toggleDeformed: () => void
  /** Animate loops the deformed shape; stopping it leaves the shape deformed. */
  toggleAnimate: () => void
  toggleColormap: () => void
  setDeformScale: (scale: DeformScale) => void
  /** The shown plot's legend range. */
  setRange: (range: LegendRangeSetting) => void
  /** Show the safety factor as a contour or as below / meets the target. */
  setFos: (fos: FosView) => void
  /** Show a result plot; an open editor closes, since a plot replaces the setup view. */
  showPlot: (plot: Plot) => void
  hidePlot: () => void
  /** Draw von Mises averaged or as element (unaveraged) values; shows the stress plot. */
  setStress: (stress: StressMode) => void
  /** Draw element edges, on a plot (stress unless one is showing). */
  showMesh: (on: boolean) => void
  showMeshQuality: (on: boolean) => void
  /**
   * A run finished: keep the plot shown if the run has it, else open on the type's first plot
   * (temperature for a thermal run); drop probes of the old result, mark its rows new.
   */
  showNewResult: (type: AnalysisType) => void
  /**
   * The study is left: nothing of it stays, neither what was picked or edited nor how its results
   * were looked at. Its faces and rows are not the next study's, whatever their ids say.
   */
  leaveStudy: () => void
  /** A tab's study is back, with what was put away of its view. */
  restoreTabFields: (fields: TabFields) => void
  /** Start from the stress plot with nothing open: the agent demo's clean slate. */
  resetResultView: () => void
  /** Edit an item or setting. Editing an existing item starts from its target unless `pick` is given. */
  openEditor: (e: Editor, pick?: Token[]) => void
  closeEditor: () => void
  toggleProbing: () => void
  stopProbing: () => void
  addProbe: (p: Probe) => void
  addSectionProbe: (p: SectionProbe) => void
  clearProbes: () => void
  /** Cut the part open with a plane, or close the section (null). */
  setClip: (clip: PlacedClip | null) => void
  /** Outline a body (its tree row hovered); an empty list takes the outline away. */
  setOutline: (faces: readonly FaceId[]) => void
  setCompare: (compare: CompareMode | null) => void
  /** A section through a point ("the weakest spot"), its cut face toward the camera. */
  sectionThrough: (at: Vec3, label: string) => void
  setPick: (pick: Token[]) => void
  /**
   * The open item panel's draft (what its OK would send), drawn on the part; null clears it.
   * Kept on the editing mode, so leaving the editor, any way, drops it.
   */
  setDraft: (draft: Draft | null) => void
  /** The open load panel's direction from the part (null: an axis or vector). Editing only. */
  setReference: (reference: Reference | null) => void
  /** A click on `face` at `at` (model mm) while a reference is being picked chooses it. */
  pickReference: (face: FaceId, at: Vec3) => void
  /** The open fixture or load panel's patch (null: the whole faces). Editing only. */
  setPatch: (patch: PatchEdit | null) => void
  /** A click on `face` at `at` (model mm) while a patch's centre is being picked: its face and centre. */
  pickPatchCentre: (face: FaceId, at: Vec3) => void
  setSelection: (faces: readonly FaceId[]) => void
  /** Select study tree rows (null: none). */
  selectRows: (rows: TreeSelection | null) => void
  toggleFace: (f: FaceId, additive: boolean) => void
  setHoverFace: (f: FaceId | null) => void
  /** Show `faces` as `source`'s preview, newest of all; null (or none) takes it back. */
  setPreview: (source: PreviewSource, faces: readonly FaceId[] | null) => void
  markSeen: (row: RunRow) => void
  /** Ask for the part's path (null closes the dialog). */
  askPartPath: (fileName: string | null) => void
  requestView: (view: StandardView | "fit") => void
  focusAt: (at: Vec3) => void
  /** Normal To, Zoom to Selection or Previous View. */
  askView: (ask: ViewAsk) => void
  /** The verdict's "Show weakest spot": the factor of safety plot, eased to the governing point. */
  showWeakestSpot: (weakest: GoverningPoint) => void
  /** The user started moving the camera (orbit, pan, zoom). */
  touchCamera: () => void
  /** Draw the results as view.set asks; fields left out stay. Animating turns Deformed on. */
  applyView: (view: ViewSettings) => void
  flashGuide: () => void
  dismissProposal: (id: string) => void
  /** Show the reason field for rejecting proposal `id`; null closes it. */
  askRejectReason: (id: string | null) => void
  /** Show how an under-held part would move (a problem row hovered or focused); null stops. */
  pointAt: (change: PointedChange | null) => void
  showMotions: (motions: readonly FreeMotion[] | null) => void
  /** A gesture started (the hint line says its keys) or ended (null). */
  setGesture: (gesture: HintGesture | null) => void
  /** The palette ran command `id`: it heads the recent commands. */
  ranCommand: (id: string) => void
  /** Select tree row `id` and scroll it into view. */
  revealRow: (id: string) => void
}

export type UiState = UiData & UiActions
/** A gallery or test seed: plain state, no actions. */
export type UiSeed = Partial<UiData>

let probeSeq = 0
export const nextProbeId = () => ++probeSeq

/** Show a result plot. The mesh quality plot is drawn in place of any result, so it goes. */
const resultPlot = (plot: Plot) => ({ plot, meshQuality: false }) as const

const NOTHING_POINTED_AT: StudyFields = {
  mode: IDLE_MODE,
  selection: [],
  treeSelection: null,
  pick: [],
  hoverFace: null,
  outline: [],
  preview: [],
  meshQuality: false,
  unseenDone: [],
  rejecting: null,
  pointed: null,
  motions: null,
  gesture: null,
}

const CLEAN_VIEW: TabFields = {
  probes: [],
  sectionProbes: [],
  clip: null,
  compare: null,
  dismissedProposal: null,
}

/** The shown tab's own fields. */
export const tabFieldsOf = (s: TabFields): TabFields => ({
  probes: s.probes,
  sectionProbes: s.sectionProbes,
  clip: s.clip,
  compare: s.compare,
  dismissedProposal: s.dismissedProposal,
})

/** Leaves an editor without touching probing. */
const leaveEditor = (mode: Mode): Mode => (mode.kind === "editing" ? IDLE_MODE : mode)

export const useUi = create<UiState>()(
  persist(
    (set, get) => ({
      ...NOTHING_POINTED_AT,
      ...CLEAN_VIEW,
      theme: "dark",
      navPreset: DEFAULT_NAV_PRESET,
      zoomAboutCentre: false,
      viewsOpen: false,
      // Results open on the stress plot; the tree's Hide sets null.
      plot: "vonMises",
      stress: "averaged",
      colormap: "rainbow",
      banded: false,
      deformation: "deformed",
      deformScale: "auto",
      undeformed: false,
      ranges: {},
      fos: "contour",
      isolate: false,
      meshView: false,
      edges: true,
      listOpen: false,
      copyStudyOpen: false,
      notesOpen: false,
      paletteOpen: false,
      shortcutsOpen: false,
      settingsOpen: false,
      problemsOpen: false,
      connectAgentOpen: false,
      activityOpen: false,
      verdictOpen: false,
      openPart: null,
      treeCollapsed: false,
      treeOpenCompact: false,
      viewRequest: { view: "iso", seq: 0 },
      focusRequest: null,
      viewAsk: null,
      cameraTouchedAt: 0,
      guideFlash: 0,
      recentCommands: [],
      rowRequest: null,

      setTheme: (theme) => set({ theme }),
      setNavPreset: (navPreset) => set({ navPreset }),
      // A closing popover or dialog takes its rows with it, so a motion they showed stops too.
      setOpen: (overlay, open) =>
        set({ [OVERLAY[overlay]]: open, ...(open ? {} : { motions: null }) }),
      toggle: (flag) => set({ [flag]: !get()[flag] }),
      toggleDeformed: () =>
        set({ deformation: get().deformation === "undeformed" ? "deformed" : "undeformed" }),
      toggleAnimate: () =>
        set({ deformation: get().deformation === "animating" ? "deformed" : "animating" }),
      toggleColormap: () => set({ colormap: get().colormap === "turbo" ? "rainbow" : "turbo" }),
      setDeformScale: (deformScale) => set({ deformScale, deformation: deformedNow(get()) }),
      setRange: (range) => {
        const plot = get().plot
        if (plot !== null) set({ ranges: { ...get().ranges, [plot]: range } })
      },
      setFos: (fos) => set({ fos, ...resultPlot("safetyFactor"), mode: leaveEditor(get().mode) }),
      showPlot: (plot) => set({ ...resultPlot(plot), mode: leaveEditor(get().mode) }),
      hidePlot: () => set({ plot: null }),
      setStress: (stress) =>
        set({ stress, ...resultPlot("vonMises"), mode: leaveEditor(get().mode) }),
      showMesh: (on) =>
        set({
          meshView: on,
          plot: get().plot ?? "vonMises",
          ...(on ? {} : { meshQuality: false }),
        }),
      showMeshQuality: (on) =>
        set(on ? { meshQuality: true, meshView: true } : { meshQuality: false }),
      showNewResult: (type) =>
        set({
          ...resultPlot(keptPlot(get().plot, type)),
          probes: [],
          sectionProbes: [],
          mode: leaveEditor(get().mode),
          unseenDone: ["mesh", "results"],
        }),
      leaveStudy: () => set({ ...NOTHING_POINTED_AT, ...CLEAN_VIEW }),
      restoreTabFields: (fields) => set(fields),
      resetResultView: () =>
        set({
          ...resultPlot("vonMises"),
          probes: [],
          sectionProbes: [],
          mode: leaveEditor(get().mode),
        }),
      openEditor: (editor, pick) => {
        const patch = editorPatch(editor, useSession.getState().snapshot)
        set({
          mode: patch === null ? { kind: "editing", editor } : { kind: "editing", editor, patch },
          pick: pick ?? editorPick(editor, useSession.getState().snapshot),
          selection: [],
          motions: null,
        })
      },
      closeEditor: () =>
        set({ mode: leaveEditor(get().mode), pick: [], selection: [], preview: [] }),
      toggleProbing: () =>
        set({ mode: get().mode.kind === "probing" ? IDLE_MODE : { kind: "probing" } }),
      stopProbing: () => set({ mode: get().mode.kind === "probing" ? IDLE_MODE : get().mode }),
      addProbe: (p) => set({ probes: [...get().probes, p] }),
      addSectionProbe: (p) => set({ sectionProbes: [...get().sectionProbes, p] }),
      clearProbes: () => set({ probes: [], sectionProbes: [] }),
      setClip: (clip) => set({ clip }),
      setCompare: (compare) => set({ compare }),
      sectionThrough: (at, label) => {
        set({ clip: { normal: facingAxis(viewLook()), through: at, label } })
        get().focusAt(at)
      },
      setPick: (pick) => set({ pick }),
      setDraft: (draft) => {
        const mode = get().mode
        if (mode.kind !== "editing") return
        if (draftKey(mode.draft ?? null) === draftKey(draft)) return
        const { draft: _old, ...editing } = mode
        set({ mode: draft === null ? editing : { ...editing, draft } })
      },
      setReference: (reference) => {
        const mode = get().mode
        if (mode.kind !== "editing") return
        const { reference: _old, ...editing } = mode
        set({ mode: reference === null ? editing : { ...editing, reference } })
      },
      pickReference: (face, at) => {
        const mode = get().mode
        const snap = useSession.getState().snapshot
        if (mode.kind !== "editing" || mode.reference?.picking !== true || snap === null) return
        const tokens = referenceTokens(mode.reference.by, face, at, snap)
        set({ mode: { ...mode, reference: { ...mode.reference, tokens, picking: false } } })
      },
      setPatch: (patch) => {
        const mode = get().mode
        if (mode.kind !== "editing") return
        const { patch: _old, ...editing } = mode
        set({ mode: patch === null ? editing : { ...editing, patch } })
      },
      pickPatchCentre: (face, at) => {
        const mode = get().mode
        const snap = useSession.getState().snapshot
        if (mode.kind !== "editing" || mode.patch?.picking !== true || snap === null) return
        set({
          mode: { ...mode, patch: { ...mode.patch, center: at, picking: false } },
          pick: facesToTokens([face], snap),
        })
      },
      setSelection: (faces) => set({ selection: [...faces] }),
      selectRows: (rows) => set({ treeSelection: rows }),
      toggleFace: (f, additive) => {
        const sel = get().selection
        const has = sel.includes(f)
        if (additive) set({ selection: has ? sel.filter((x) => x !== f) : [...sel, f] })
        else set({ selection: has && sel.length === 1 ? [] : [f] })
      },
      setOutline: (faces) => {
        if (faces.length !== 0 || get().outline.length !== 0) set({ outline: faces })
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
      dismissProposal: (id) => set({ dismissedProposal: id }),
      pointAt: (pointed) => set({ pointed }),
      showMotions: (motions) =>
        set({ motions: motions === null || motions.length === 0 ? null : motions }),
      askRejectReason: (id) => set({ rejecting: id }),
      setGesture: (gesture) => set({ gesture }),
      ranCommand: (id) => set({ recentCommands: rememberRecent(get().recentCommands, id) }),
      revealRow: (id) =>
        set({
          treeSelection: onlyRow(id),
          rowRequest: { id, seq: (get().rowRequest?.seq ?? 0) + 1 },
        }),
      focusAt: (at) => set({ focusRequest: { at, seq: (get().focusRequest?.seq ?? 0) + 1 } }),
      askView: (ask) => set({ viewAsk: { ask, seq: (get().viewAsk?.seq ?? 0) + 1 } }),
      showWeakestSpot: (weakest) => {
        get().showPlot("safetyFactor")
        get().focusAt(weakest.at)
      },
      touchCamera: () => set({ cameraTouchedAt: Date.now() }),
      applyView: (v) => {
        if (v.plot === null) get().hidePlot()
        else if (v.plot !== undefined) get().showPlot(v.plot)
        if (v.fos !== undefined) get().setFos(v.fos)
        if (v.range !== undefined) get().setRange(v.range)
        if (v.meshView !== undefined) get().showMesh(v.meshView)
        if (v.meshQuality !== undefined) get().showMeshQuality(v.meshQuality)
        if (v.probes !== undefined) get().clearProbes()
        if (v.verdictDetails !== undefined) get().setOpen("verdict", v.verdictDetails)
        set({
          ...(v.banded === undefined ? {} : { banded: v.banded }),
          ...(v.edges === undefined ? {} : { edges: v.edges }),
          ...(v.colormap === undefined ? {} : { colormap: v.colormap }),
          ...(v.clip === undefined ? {} : { clip: v.clip }),
          ...(v.compare === undefined ? {} : { compare: v.compare }),
          ...(v.stress === undefined ? {} : { stress: v.stress }),
          ...(typeof v.deformed === "boolean" || v.deformed === undefined
            ? {}
            : { deformScale: v.deformed }),
          ...(v.undeformed === undefined ? {} : { undeformed: v.undeformed }),
          ...(v.isolate === undefined ? {} : { isolate: v.isolate !== null }),
          deformation: deformationAfter(get().deformation, v),
        })
      },
    }),
    {
      name: "loadpath.ui",
      version: 3,
      // Stored state is read from outside the program: an unknown preset falls back to the default.
      merge: (stored, current) => {
        const p = (stored ?? {}) as Partial<UiData>
        return {
          ...current,
          ...p,
          navPreset: navPresetOf(p.navPreset),
          zoomAboutCentre: p.zoomAboutCentre === true,
          recentCommands: Array.isArray(p.recentCommands)
            ? p.recentCommands.filter((id) => typeof id === "string").slice(0, 5)
            : [],
        }
      },
      partialize: (s) => ({
        theme: s.theme,
        navPreset: s.navPreset,
        zoomAboutCentre: s.zoomAboutCentre,
        colormap: s.colormap,
        banded: s.banded,
        treeCollapsed: s.treeCollapsed,
        edges: s.edges,
        recentCommands: s.recentCommands,
      }),
    },
  ),
)

/** The plot a new run shows: the one on screen when the run has it, else the type's first. */
const keptPlot = (plot: Plot | null, type: AnalysisType): Plot =>
  plot !== null && hasPlot(type, plot) ? plot : ANALYSIS_UI[type].firstPlot

// The session's news the UI follows: a finished run shows its result, a new part is framed.
useSession.subscribe((s, prev) => {
  if (s.run !== prev.run && s.run.state === "done") {
    const snap = s.snapshot
    useUi
      .getState()
      .showNewResult(snap?.results?.summary.analysis ?? snap?.analysis.type ?? "static")
  }
  // An undo or redo shows what it moved: the row selected, the item's faces picked.
  if (s.revealed !== prev.revealed && s.revealed !== null) {
    const { row } = s.revealed
    // The snapshot types face ids as plain strings; they are the part's face ids.
    const faces = (s.snapshot?.items.find((i) => i.id === row)?.faces ?? []) as readonly FaceId[]
    useUi.getState().setSelection(faces)
    useUi.getState().revealRow(row)
  }
  if (s.geometry !== prev.geometry && s.geometry !== null) useUi.getState().requestView("fit")
})
