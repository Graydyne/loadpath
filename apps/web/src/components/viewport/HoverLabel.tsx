import type { RefObject } from "react"
import type { FaceId } from "@loadpath/contracts"
import { faceInfoMap, geometryNames } from "../../lib/study-view"
import type { StudySnapshot } from "../../protocol"
import { useSession } from "../../state/session-store"
import { useUi } from "../../state/ui-store"

/** The DOM node the viewport moves with the pointer (no React state per mouse move). */
export interface HoverLabelRef {
  el: HTMLDivElement | null
}

const KIND: Record<string, string> = {
  plane: "Plane",
  cylinder: "Cylinder",
  cone: "Cone",
  sphere: "Sphere",
  torus: "Torus",
  other: "Face",
}

const auto = (n: { source: string }) => (n.source === "feature" ? 1 : 0)

/** Most specific name for a face: the smallest named set that contains it. */
function faceName(f: FaceId, snap: StudySnapshot): { name: string; detail: string } {
  const named = geometryNames(snap)
    .filter((n) => n.source !== "member" && n.faces.includes(f))
    .toSorted((a, b) => a.faces.length - b.faces.length || auto(a) - auto(b))
  const info = faceInfoMap(snap).get(f)
  const kind = info ? (KIND[info.kind] ?? "Face") : "Face"
  const user = named.find((n) => n.source === "selection")
  const best = named[0]
  return {
    name: best?.name ?? f,
    detail: [kind, user && user !== best ? user.name : null, f].filter(Boolean).join(" · "),
  }
}

export function HoverLabel({ labelRef }: { labelRef: RefObject<HoverLabelRef> }) {
  const hover = useUi((s) => s.hoverFace)
  const probing = useUi((s) => s.mode.kind === "probing")
  const snap = useSession((s) => s.snapshot)
  const label = hover && snap && !probing ? faceName(hover, snap) : null
  return (
    <div
      ref={(el) => {
        labelRef.current.el = el
      }}
      className={`pointer-events-none absolute top-0 left-0 rounded-[6px] bg-tip px-2 py-1 whitespace-nowrap shadow-[var(--shadow-pop)] ${label ? "opacity-100" : "opacity-0"}`}
    >
      {label ? (
        <>
          <span className="num text-xs font-medium text-tip-ink">{label.name}</span>
          <span className="ml-2 text-caption text-tip-ink">{label.detail}</span>
        </>
      ) : null}
    </div>
  )
}
