import type { RefObject } from "react"
import type { FaceId } from "@loadpath/contracts"
import { faceName, type PlaceName } from "@loadpath/study"
import { partPlaces } from "../../lib/study-view"
import type { StudySnapshot } from "../../protocol"
import { useSession } from "../../state/session-store"
import { useUi } from "../../state/ui-store"

/** The DOM node the viewport moves with the pointer (no React state per mouse move). */
export interface HoverLabelRef {
  el: HTMLDivElement | null
}

/**
 * What the hover label says about a face: the namer's plain words ("the back face of the
 * upright"), never a face id, selector or handle. Typed `PlaceName`, which only the namer makes.
 */
export function hoverWords(face: FaceId, snap: StudySnapshot): PlaceName | null {
  const places = partPlaces(snap)
  return places === null ? null : faceName(places, face)
}

export function HoverLabel({ labelRef }: { labelRef: RefObject<HoverLabelRef> }) {
  const hover = useUi((s) => s.hoverFace)
  const probing = useUi((s) => s.mode.kind === "probing")
  const snap = useSession((s) => s.snapshot)
  const words = hover && snap && !probing ? hoverWords(hover, snap) : null
  return (
    <div
      ref={(el) => {
        labelRef.current.el = el
      }}
      className={`pointer-events-none absolute top-0 left-0 rounded-[6px] bg-tip px-2 py-1 whitespace-nowrap shadow-[var(--shadow-pop)] ${words ? "opacity-100" : "opacity-0"}`}
    >
      {words ? <span className="text-xs font-medium text-tip-ink">{words}</span> : null}
    </div>
  )
}
