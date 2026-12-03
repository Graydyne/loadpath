import type { RunRow } from "../lib/tree-status"
import type { ProbeAnchor } from "../lib/probe"
import { create } from "zustand"
import { persist } from "zustand/middleware"
import type { ColormapName } from "@loadpath/viewport"
import type { Plot } from "../lib/plot"
import { editorPick, type Token } from "../lib/selection"
import type { FaceId, LoadKind, SupportKind, Vec3 } from "../protocol"
import { useSession } from "./session-store"

/**
 * UI-only state: what is open, selected, hovered and how results are drawn.
 * Study state lives in the session (see session-store.ts), never here.
 */

export type { Plot }
export type StandardView = "front" | "back" | "left" | "right" | "top" | "bottom" | "iso"

export type Editor =
  | { readonly kind: "material" }
  | { readonly kind: "fixture"; readonly itemId?: string; readonly preset?: SupportKind }
  | { readonly kind: "load"; readonly itemId?: string; readonly preset?: LoadKind }
  | { readonly kind: "mesh" }
  | { readonly kind: "refine"; readonly itemId?: string }
  | { readonly kind: "study" }

/** A probe is a place on the result mesh; its value is read from the active plot (lib/probe). */
export type Probe = ProbeAnchor

interface UiState {
  theme: "dark" | "light"
  editor: Editor | null
  /** Faces picked in the viewport (preselection, or the open PropertiesPanel's selection box). */
  selection: FaceId[]
  /** Contents of the open PropertiesPanel's selection box. Viewport clicks edit it. */
  pick: Token[]
  hoverFace: FaceId | null
  previewFaces: readonly FaceId[]
  plot: Plot | null
  colormap: ColormapName
  banded: boolean
  deformed: boolean
  animate: boolean
  trueScale: boolean
  meshView: boolean
  edges: boolean
  probeMode: boolean
  probes: Probe[]
  paletteOpen: boolean
  problemsOpen: boolean
  /** The "Connect an agent" help dialog. */
  connectAgentOpen: boolean
  /** The "Open part" path dialog (browser only: a page cannot read a file's path). Null = closed. */
  openPart: { readonly path: string } | null
  /** The study tree is folded to its title (persists). */
  treeCollapsed: boolean
  /** The activity feed is open above its pill. */
  activityOpen: boolean
  /** The verdict card shows its checks, singular spots and setup. */
  verdictOpen: boolean
  /** Tree rows whose run work finished and that the user has not looked at yet (a check icon). */
  unseenDone: readonly RunRow[]
  viewRequest: { view: StandardView | "fit"; seq: number }
  focusRequest: { at: Vec3; seq: number } | null

  set: (patch: Partial<Omit<UiState, "set">>) => void
  openEditor: (e: Editor, pick?: Token[]) => void
  closeEditor: () => void
  toggleFace: (f: FaceId, additive: boolean) => void
  requestView: (view: StandardView | "fit") => void
  focusAt: (at: Vec3) => void
}

let probeSeq = 0
export const nextProbeId = () => ++probeSeq

export const useUi = create<UiState>()(
  persist(
    (set, get) => ({
      theme: "dark",
      editor: null,
      selection: [],
      pick: [],
      hoverFace: null,
      previewFaces: [],
      // Results open on the stress plot; the tree's Hide sets null.
      plot: "vonMises",
      colormap: "rainbow",
      banded: false,
      deformed: true,
      animate: false,
      trueScale: false,
      meshView: false,
      edges: true,
      probeMode: false,
      probes: [],
      paletteOpen: false,
      problemsOpen: false,
      connectAgentOpen: false,
      openPart: null,
      treeCollapsed: false,
      activityOpen: false,
      verdictOpen: false,
      unseenDone: [],
      viewRequest: { view: "iso", seq: 0 },
      focusRequest: null,

      set: (patch) => set(patch),
      // Editing an existing item starts from its current target unless the caller passes a pick.
      openEditor: (editor, pick) =>
        set({
          editor,
          pick: pick ?? editorPick(editor, useSession.getState().snapshot),
          probeMode: false,
          selection: [],
        }),
      closeEditor: () => set({ editor: null, pick: [], selection: [], previewFaces: [] }),
      toggleFace: (f, additive) => {
        const sel = get().selection
        const has = sel.includes(f)
        if (additive) set({ selection: has ? sel.filter((x) => x !== f) : [...sel, f] })
        else set({ selection: has && sel.length === 1 ? [] : [f] })
      },
      requestView: (view) => set({ viewRequest: { view, seq: get().viewRequest.seq + 1 } }),
      focusAt: (at) => set({ focusRequest: { at, seq: (get().focusRequest?.seq ?? 0) + 1 } }),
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
