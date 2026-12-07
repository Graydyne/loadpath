import type { FaceId } from "@loadpath/contracts"
import { create } from "zustand"

/*
 * The viewport's own menus: the right-click menu for what is under the pointer and the Select
 * Other list of every face there, nearest first. Where they open is in client pixels (from
 * the window's top-left corner). `xray` is the face a Select Other row is showing: it is drawn
 * through whatever hides it, so the inside of a hole or a back face can be seen before picking.
 */

/** Where a menu opens, and the faces under that spot, nearest first (none over empty space). */
export interface MenuSpot {
  readonly x: number
  readonly y: number
  readonly faces: readonly FaceId[]
}

export type ViewMenu =
  | { readonly kind: "context"; readonly spot: MenuSpot }
  | { readonly kind: "other"; readonly spot: MenuSpot }

interface ViewMenuState {
  readonly menu: ViewMenu | null
  readonly xray: FaceId | null
  readonly open: (menu: ViewMenu) => void
  readonly close: () => void
  readonly showXray: (face: FaceId | null) => void
  /** The mounted viewport's way to open its menu from the keyboard (Shift+F10). */
  readonly keyOpener: (() => void) | null
  readonly setKeyOpener: (open: (() => void) | null) => void
}

export const useViewMenu = create<ViewMenuState>()((set) => ({
  menu: null,
  xray: null,
  open: (menu) => set({ menu, xray: null }),
  close: () => set({ menu: null, xray: null }),
  showXray: (xray) => set({ xray }),
  keyOpener: null,
  setKeyOpener: (keyOpener) => set({ keyOpener }),
}))

/** Open the viewport's right-click menu from the keyboard, if a viewport is showing. */
export const openViewMenu = () => useViewMenu.getState().keyOpener?.()
