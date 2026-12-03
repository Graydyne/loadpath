import { useFrame, useThree } from "@react-three/fiber"
import { useEffect, useMemo, useRef, type CSSProperties, type Ref, type RefObject } from "react"
import { Vector3, type Group } from "three"
import type { Callout } from "../../lib/probe"
import { placeLabels } from "../../lib/label-layout"
import { cn } from "@/lib/utils"
import { deformAt, projectToScreen } from "./frame"

/** Callout elements by key: the DOM layer registers them, the projector moves them. */
export type CalloutRegistry = RefObject<Map<string, HTMLDivElement>>

/**
 * Inside the Canvas, inside the model group: projects every callout's anchor (on the deformed
 * shape, as the part shader draws it) to the screen each frame, picks a side for each label so
 * none covers another, and moves its element there. Plain DOM moved imperatively, in one React
 * tree: no per-label React root (drei Html), whose mount race once left the Max callout empty.
 */
export function CalloutProjector({
  callouts,
  registry,
  deform,
  animate,
}: {
  callouts: readonly Callout[]
  registry: CalloutRegistry
  deform: number
  animate: boolean
}) {
  const anchor = useRef<Group>(null)
  const v = useMemo(() => new Vector3(), [])
  const invalidate = useThree((s) => s.invalidate)
  // New labels mount after this render: draw one more frame so they get placed.
  useEffect(() => invalidate())
  useFrame((state) => {
    const g = anchor.current
    if (!g) return
    const d = deformAt(state.clock.elapsedTime, deform, animate)
    const { width, height } = state.size
    const shown = callouts.flatMap((c) => {
      const el = registry.current.get(c.key)
      if (!el) return []
      v.set(c.at[0] + c.shift[0] * d, c.at[1] + c.shift[1] * d, c.at[2] + c.shift[2] * d)
      const p = projectToScreen(g, v, state.camera, { width, height })
      const box = el.lastElementChild
      return [
        {
          el,
          visible: p.visible,
          x: p.x,
          y: p.y,
          w: box instanceof HTMLElement ? box.offsetWidth : 0,
          h: box instanceof HTMLElement ? box.offsetHeight : 0,
        },
      ]
    })
    const sides = placeLabels(shown, { width, height })
    shown.forEach((s, i) => {
      const side = sides[i] ?? { x: "e", y: "n" }
      s.el.style.transform = `translate(${s.x}px, ${s.y}px)`
      s.el.style.visibility = s.visible ? "visible" : "hidden"
      s.el.dataset.x = side.x
      s.el.dataset.y = side.y
    })
  })
  return <group ref={anchor} />
}

/** Which way a label sits from its dot: east or west, north or south. */
export interface CalloutSide {
  readonly x: "e" | "w"
  readonly y: "n" | "s"
}

/**
 * One label pinned to the part: a dot, a leader and one line of text. Max/Min, probes and
 * singular spots all use it. A singular spot (or a probe inside one) gets a hatched dot, the
 * same mark as the hatched region and the legend note, and says "singular" in its text; the label
 * keeps the normal ink, because colour is only for fail.
 */
export function CalloutLabel({
  callout: c,
  ref,
  side,
  style,
}: {
  callout: Callout
  ref?: Ref<HTMLDivElement>
  /** Fixed side for a static label; the projector sets it per frame otherwise. */
  side?: CalloutSide
  style?: CSSProperties
}) {
  return (
    <div
      ref={ref}
      className="group absolute top-0 left-0"
      style={style}
      data-x={side?.x}
      data-y={side?.y}
      aria-label={`${c.label}: ${c.text}`}
    >
      <span
        className={cn(
          "absolute -top-1 -left-1 size-2 rounded-full ring-2 ring-[var(--overlay)]",
          c.tone === "singular"
            ? "bg-[repeating-linear-gradient(45deg,var(--text)_0_1.5px,var(--overlay)_1.5px_3px)]"
            : "bg-text",
        )}
      />
      {/* Drawn up and to the right; flipped about the dot when the label sits elsewhere. */}
      <svg
        width="24"
        height="24"
        className="absolute -top-[24px] left-0 origin-bottom-left overflow-visible group-data-[x=w]:-scale-x-100 group-data-[y=s]:-scale-y-100"
        aria-hidden
      >
        <line x1="0" y1="24" x2="20" y2="4" stroke="var(--text)" strokeWidth="1" />
      </svg>
      <div className="float absolute -top-[36px] left-[20px] rounded-md px-2 py-1 text-xs whitespace-nowrap group-data-[x=w]:right-[20px] group-data-[x=w]:left-auto group-data-[y=s]:top-[10px]">
        <span className="font-medium">{c.label}</span>
        <span className="tnum"> {c.text}</span>
      </div>
    </div>
  )
}

/** The labels over the canvas, placed each frame by {@link CalloutProjector}. */
export function CalloutLayer({
  callouts,
  registry,
}: {
  callouts: readonly Callout[]
  registry: CalloutRegistry
}) {
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {callouts.map((c) => (
        <CalloutLabel
          key={c.key}
          callout={c}
          ref={(el) => {
            if (el) registry.current.set(c.key, el)
            else registry.current.delete(c.key)
          }}
          style={{ visibility: "hidden" }}
        />
      ))}
    </div>
  )
}
