import type { SessionEvent, ViewerReport } from "@loadpath/contracts"
import { CAMERA_GRACE_MS } from "@loadpath/session-core"
import { navigateTo } from "../components/shell/command-context"
import { anchorAt } from "../lib/probe-pin"
import { facesLook } from "../lib/normal-to"
import { faceInfoMap } from "../lib/study-view"
import { useSession } from "./session-store"
import { nextProbeId, useUi } from "./ui-store"

/*
 * The app's viewport, as the session sees it. Outward: the user moved the camera (so an agent's
 * view.focus leaves it alone for a few seconds). Inward: an agent's view.focus moves the camera
 * target, exactly as the verdict's "Show weakest spot" does, and view.set draws the results its
 * way. The session already decided whether the camera may move; the app checks once more, for a
 * touch that crossed the event on the wire.
 */

/** What this module needs of a client: to report the viewer and to hear the session's events. */
export interface ViewerLink {
  viewer(report: ViewerReport): void
  subscribe(listener: (event: SessionEvent) => void): () => void
}

/** Report camera touches at most this often: one per gesture is enough. */
const TOUCH_REPORT_MS = 500

/** Apply one session event to the view; anything else is not this module's. */
export function applyViewEvent(event: SessionEvent, now = Date.now()): void {
  const ui = useUi.getState()
  const cameraFree = now - ui.cameraTouchedAt >= CAMERA_GRACE_MS
  switch (event.type) {
    case "view.focus": {
      if (!event.camera || !cameraFree) return
      if (event.normal === undefined) {
        ui.focusAt(event.at)
        return
      }
      // Normal To, as Ctrl+8 does it: straight at the faces, the other side when already there.
      const look = facesLook(faceInfoMap(useSession.getState().snapshot), event.normal)
      ui.askView({ kind: "normal", normal: look?.normal ?? null, at: look?.at ?? event.at })
      return
    }
    case "view.turn":
      if (!event.camera || !cameraFree) return
      if (event.view === "previous") ui.askView({ kind: "previous" })
      else ui.requestView(event.view)
      return
    case "view.set": {
      const { type: _type, author: _author, ...view } = event
      ui.applyView(view)
      return
    }
    case "selection.set":
      ui.setSelection(event.faces)
      if (event.item !== null) ui.revealRow(event.item)
      return
    case "report.show":
      navigateTo("/report")
      return
    case "probe.pinned": {
      // On the result being drawn; before it has loaded there is nothing to pin it to.
      const result = useSession.getState().results
      if (result === null) return
      ui.addProbe({
        id: nextProbeId(),
        resultKey: result.key,
        ...anchorAt(result.surface, event.at),
      })
      return
    }
    case "command.applied":
    case "command.read":
    case "study.changed":
    case "geometry.changed":
    case "selection.rematched":
    case "run.progress":
    case "run.finished":
    case "part.changed":
    case "run.failed":
    case "run.cancelled":
    case "job.ended":
    case "proposal.changed":
    case "markups.changed":
    case "agents.connected":
    case "agents.paused":
    case "standards.changed":
      return
  }
}

/** Link the viewport to the session until the returned function is called. */
export function syncViewer(link: ViewerLink): () => void {
  let reported = 0
  const stopTouches = useUi.subscribe((s, prev) => {
    if (s.cameraTouchedAt === prev.cameraTouchedAt) return
    if (s.cameraTouchedAt - reported < TOUCH_REPORT_MS) return
    reported = s.cameraTouchedAt
    link.viewer({ cameraTouched: true })
  })
  const stopEvents = link.subscribe((event) => applyViewEvent(event))
  return () => {
    stopTouches()
    stopEvents()
  }
}
