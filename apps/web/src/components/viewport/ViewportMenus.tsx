import { useEffect, type RefObject } from "react"
import type { FaceId } from "@loadpath/contracts"
import { PointMenu } from "@/components/common/menus"
import { contextMenuItems, selectOtherItems, type MenuActions } from "../../lib/view-menu-items"
import { facesCentroid } from "./scene-data"
import { facesToTokens, tokenFaces } from "../../lib/selection"
import { editorOf, picksFaces } from "../../state/editor"
import { useSession } from "../../state/session-store"
import { useUi } from "../../state/ui-store"
import { openViewMenu, useViewMenu, type MenuSpot } from "../../state/view-menu"
import { commandContext, useCommandContext } from "../shell/command-context"
import type { PickerApi } from "./FacePicker"
import type { DrawnSurface } from "./scene-data"

/** A right press that moves less than this (px) before it lifts is a click: it opens the menu. */
export const MENU_CLICK_SLOP_PX = 4

/** Select `faces`, or put them in the open panel's selection box, as a click on them would. */
function select(faces: readonly FaceId[]) {
  const ui = useUi.getState()
  const snap = useSession.getState().snapshot
  if (picksFaces(editorOf(ui.mode)) && snap !== null) {
    const fresh = faces.filter((f) => !tokenFaces(ui.pick).includes(f))
    ui.setPick([...ui.pick, ...facesToTokens(fresh, snap)])
  } else ui.setSelection(faces)
}

/**
 * The viewport's right-click menu and Select Other list. A right click that does not drag opens
 * the menu for what is under the pointer; a right drag stays the preset's (it pans in
 * SolidWorks). Shift+F10 opens it at the hovered face, or the selection.
 */
export function ViewportMenus({
  root,
  picker,
  surface,
  byFace,
}: {
  root: RefObject<HTMLDivElement | null>
  picker: RefObject<PickerApi | null>
  surface: DrawnSurface
  byFace: Map<FaceId, number[]>
}) {
  const menu = useViewMenu((s) => s.menu)
  const open = useViewMenu((s) => s.open)
  const closeMenu = useViewMenu((s) => s.close)
  const showXray = useViewMenu((s) => s.showXray)
  const ctx = useCommandContext()

  useEffect(() => {
    const el = root.current
    if (el === null) return
    let down: { x: number; y: number } | null = null
    // The picker works in the canvas's own pixels; menus open at client pixels.
    const canvasRect = () => (el.querySelector("canvas") ?? el).getBoundingClientRect()
    const facesAt = (x: number, y: number) => {
      const r = canvasRect()
      return picker.current?.facesAt(x - r.left, y - r.top) ?? []
    }
    const onDown = (e: PointerEvent) => {
      if (e.button === 2) down = { x: e.clientX, y: e.clientY }
    }
    const onUp = (e: PointerEvent) => {
      if (e.button !== 2 || down === null) return
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y)
      down = null
      // A drag was the preset's pan or orbit; only a click opens the menu.
      if (moved > MENU_CLICK_SLOP_PX) return
      const faces = facesAt(e.clientX, e.clientY)
      useViewMenu.getState().open({ kind: "context", spot: { x: e.clientX, y: e.clientY, faces } })
    }
    // The browser's own menu never opens over the view; the Menu key opens ours.
    const onContext = (e: MouseEvent) => {
      e.preventDefault()
      if (e.button === 0 && e.detail === 0) openViewMenu()
    }
    const openFromKeys = () => {
      const ui = useUi.getState()
      const faces = ui.hoverFace !== null ? [ui.hoverFace] : ui.selection
      const centre = faces.length > 0 ? facesCentroid(surface, byFace, faces) : null
      const shown = centre === null ? null : (picker.current?.screenOf(centre) ?? null)
      const r = canvasRect()
      const spot: MenuSpot =
        shown === null
          ? { x: r.left + r.width / 2, y: r.top + r.height / 2, faces: [] }
          : { x: r.left + shown.x, y: r.top + shown.y, faces }
      useViewMenu.getState().open({ kind: "context", spot })
    }
    useViewMenu.getState().setKeyOpener(openFromKeys)
    el.addEventListener("pointerdown", onDown, true)
    el.addEventListener("pointerup", onUp, true)
    el.addEventListener("contextmenu", onContext)
    return () => {
      el.removeEventListener("pointerdown", onDown, true)
      el.removeEventListener("pointerup", onUp, true)
      el.removeEventListener("contextmenu", onContext)
      useViewMenu.getState().setKeyOpener(null)
    }
  }, [root, picker, surface, byFace])

  if (menu === null) return null
  const { spot } = menu
  // Choosing Select Other opens the list as the menu closes: only close the menu still shown.
  const close = () => {
    if (useViewMenu.getState().menu === menu) closeMenu()
  }
  const actions: MenuActions = {
    fresh: commandContext,
    select,
    selectOther: () => open({ kind: "other", spot }),
    xray: showXray,
  }
  return menu.kind === "context" ? (
    <PointMenu
      x={spot.x}
      y={spot.y}
      label="Actions here"
      items={contextMenuItems(ctx, spot.faces, actions)}
      onClose={close}
      key="context"
    />
  ) : (
    <PointMenu
      x={spot.x}
      y={spot.y}
      label="Select other: every face under the pointer, nearest first"
      items={selectOtherItems(ctx, spot.faces, actions)}
      onClose={close}
      key="other"
    />
  )
}
