import { useFrame, useThree } from "@react-three/fiber"
import { useEffect, useMemo, useRef, type CSSProperties, type Ref, type RefObject } from "react"
import { Vector3, type Group } from "three"
import type { Vec3 } from "@loadpath/contracts"
import { calloutLine, type Callout } from "../../lib/probe"
import type { AgentFocus } from "../../state/session-store"
import { type Label, placeLabels, type Rect } from "../../lib/label-layout"
import { overlayRects, type RightPanel } from "../../lib/panels"
import { useAgentGlide } from "./AgentCursor"
import { cn } from "@/lib/utils"
import { hiddenFrom, type Triangles } from "@loadpath/viewport"
import { deformAt, facingFrom, projectToScreen } from "./frame"

/** Overlay elements are moved imperatively each frame, so motion never re-renders React. */
const moveTo = (el: HTMLElement, x: number, y: number) => {
  el.style.transform = `translate(${x}px, ${y}px)`
}

const sideTo = (el: HTMLElement, side: { readonly x: string; readonly y: string }) => {
  el.dataset.x = side.x
  el.dataset.y = side.y
}

/** The left column's panels on screen, in canvas pixels: labels keep off them. */
function panelRects(canvas: HTMLElement): Rect[] {
  let scope = canvas.parentElement
  while (scope !== null && scope.querySelector("[data-overlay-panels]") === null)
    scope = scope.parentElement
  if (scope === null) return []
  const origin = canvas.getBoundingClientRect()
  return [...scope.querySelectorAll<HTMLElement>("[data-overlay-panels] > *")].flatMap((el) => {
    const b = el.getBoundingClientRect()
    return b.width === 0 || b.height === 0
      ? []
      : [
          {
            l: b.left - origin.left,
            t: b.top - origin.top,
            r: b.right - origin.left,
            b: b.bottom - origin.top,
          },
        ]
  })
}

/** Callout elements by key: the DOM layer registers them, the projector moves them. */
export type CalloutRegistry = RefObject<Map<string, HTMLDivElement>>

/** The agent's pointer, its mark over the canvas and whether its words are showing. */
export interface AgentOverlay {
  readonly focus: AgentFocus
  readonly at: Vec3
  readonly mark: RefObject<HTMLDivElement | null>
  readonly visible: boolean
}

/** The agent's name and words, as one label beside its pointer (their `data-agent-tags` box). */
function agentLabel(mark: HTMLElement, x: number, y: number, visible: boolean): Label | null {
  const tags = mark.querySelector<HTMLElement>("[data-agent-tags]")
  if (tags === null) return null
  return { x, y, w: tags.offsetWidth, h: tags.offsetHeight, visible, agent: true }
}

/**
 * Inside the Canvas, inside the model group: the one layout owner for labels in the scene. Each
 * frame it glides the agent's pointer and moves its mark, then projects every callout's anchor
 * (on the deformed shape, as the part shader draws it) to the screen, picks a side for each label
 * so none covers another or the agent's words, and moves its element there. Plain DOM moved
 * imperatively, in one React tree: no per-label React root (drei Html), whose mount race once
 * left the Max callout empty.
 */
export function CalloutProjector({
  callouts,
  registry,
  deform,
  animate,
  agent,
  part,
  right,
}: {
  callouts: readonly Callout[]
  registry: CalloutRegistry
  deform: number
  animate: boolean
  agent: AgentOverlay | null
  /** The undeformed surface: a callout whose point it hides from this view is not drawn. */
  part: Triangles | null
  /** The right column's panel, if one is open: labels keep off it and the view cube. */
  right: RightPanel
}) {
  const anchor = useRef<Group>(null)
  // Hidden or not per callout, for the view direction it was worked out from.
  const hidden = useRef<{
    facing: readonly number[]
    part: Triangles | null
    by: Map<string, boolean>
  }>({
    facing: [],
    part: null,
    by: new Map(),
  })
  const v = useMemo(() => new Vector3(), [])
  const invalidate = useThree((s) => s.invalidate)
  const glide = useAgentGlide(agent?.focus ?? null, agent?.at ?? null)
  // New labels mount after this render: draw one more frame so they get placed.
  useEffect(() => invalidate())
  useFrame((state) => {
    const g = anchor.current
    if (!g) return
    const { width, height } = state.size
    const taken: Rect[] = overlayRects({ width, height }, right, panelRects(state.gl.domElement))
    // The agent first: its words are where it is working, so the callouts make way for them. They
    // are laid out as one more label, by the same rule.
    const mark = agent?.mark.current
    let words: Label | null = null
    if (glide && mark) {
      const step = glide(state.clock.elapsedTime)
      const p = projectToScreen(g, step.at, state.camera, { width, height })
      moveTo(mark, p.x, p.y)
      words = agentLabel(mark, p.x, p.y, agent?.visible === true)
      // Rendering is on demand: keep asking for frames until the glide lands.
      if (step.moving) state.invalidate()
    }
    const d = deformAt(state.clock.elapsedTime, deform, animate)
    const facing = facingFrom(g, state.camera)
    const was = hidden.current
    if (was.part !== part || facing.some((x, i) => Math.abs(x - (was.facing[i] ?? 9)) > 1e-4))
      hidden.current = { facing, part, by: new Map() }
    const covered = (c: Callout) => {
      if (part === null) return false
      let h = hidden.current.by.get(c.key)
      if (h === undefined) {
        h = hiddenFrom(part, c.at, facing)
        hidden.current.by.set(c.key, h)
      }
      return h
    }
    const shown = callouts.flatMap((c) => {
      const el = registry.current.get(c.key)
      if (!el) return []
      v.set(c.at[0] + c.shift[0] * d, c.at[1] + c.shift[1] * d, c.at[2] + c.shift[2] * d)
      const p = projectToScreen(g, v, state.camera, { width, height })
      const box = el.lastElementChild
      return [
        {
          el,
          visible: p.visible && !covered(c),
          x: p.x,
          y: p.y,
          w: box instanceof HTMLElement ? box.offsetWidth : 0,
          h: box instanceof HTMLElement ? box.offsetHeight : 0,
        },
      ]
    })
    const [agentSide, ...sides] = placeLabels(
      [words ?? { x: 0, y: 0, w: 0, h: 0, visible: false, agent: true }, ...shown],
      { width, height },
      taken,
    )
    if (mark && agentSide) sideTo(mark, agentSide)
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
 * One label pinned to the part: a dot, a leader and one line of text. Max/Min, probes, singular
 * spots and review notes (a square dot) all use it. A singular spot (or a probe inside one) gets a hatched dot, the
 * same mark as the hatched region and the legend note, and says "sharp corner, excluded"; the label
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
      aria-label={calloutLine(c)}
    >
      <span
        className={cn(
          "absolute -top-1 -left-1 size-2 ring-2 ring-[var(--overlay)]",
          c.tone === "note" ? "rounded-[2px]" : "rounded-full",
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
      {/* data-pinned: placed by the label layout at a point on the part, not a docked panel. */}
      <div
        data-pinned
        className="float absolute -top-[36px] left-[20px] rounded-md px-2 py-1 text-xs whitespace-nowrap group-data-[x=w]:right-[20px] group-data-[x=w]:left-auto group-data-[y=s]:top-[10px]"
      >
        {c.text === "" ? (
          <span className="font-medium">{c.label}</span>
        ) : (
          <>
            <span className="font-medium">{c.label}:</span>
            <span className="tnum"> {c.text}</span>
          </>
        )}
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
