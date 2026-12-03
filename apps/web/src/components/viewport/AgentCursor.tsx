import { useFrame, useThree } from "@react-three/fiber"
import { useEffect, useMemo, useRef, useState, type Ref, type RefObject } from "react"
import { Vector3, type Group } from "three"
import type { Vec3 } from "@loadpath/viewport/three"
import type { AgentFocus } from "../../state/session-store"
import { projectToScreen } from "./frame"

const GLIDE_S = 0.45
const smoothstep = (t: number) => t * t * (3 - 2 * t)

/** Overlay elements are moved imperatively each frame, so pointer motion never re-renders React. */
const moveTo = (el: HTMLElement, x: number, y: number) => {
  el.style.transform = `translate(${x}px, ${y}px)`
}

/**
 * Inside the Canvas, inside the model group: glides the agent's pointer to `at` (a 0.45 s
 * smoothstep) and moves the {@link AgentCursorMark} element over the canvas to that point each
 * frame. Plain DOM moved imperatively, like the callouts: drei's Html gave every cursor its own
 * React root, whose synchronous unmount raced the render.
 */
export function AgentCursor({
  focus,
  at,
  mark,
}: {
  focus: AgentFocus
  at: Vec3
  mark: RefObject<HTMLDivElement | null>
}) {
  const group = useRef<Group>(null)
  const [ax, ay, az] = at
  const target = useMemo(() => new Vector3(ax, ay, az), [ax, ay, az])
  const invalidate = useThree((s) => s.invalidate)
  const clock = useThree((s) => s.clock)
  // Scratch vectors live for the component's lifetime; the frame loop only copies into them.
  const [origin] = useState(() => new Vector3())
  const [last] = useState(() => new Vector3())
  // The group's own origin: it sits at the cursor once the glide has moved it.
  const [origin0] = useState(() => new Vector3())
  const glide = useRef<{ seq: number; start: number } | null>(null)

  // A new focus starts a glide from wherever the cursor is; one frame starts the loop below.
  useEffect(() => {
    origin.copy(glide.current ? last : target)
    glide.current = { seq: focus.seq, start: clock.getElapsedTime() }
    invalidate()
  }, [focus.seq, target, origin, last, clock, invalidate])

  useFrame((s) => {
    const g = group.current
    if (!g || !glide.current) return
    const t = Math.min(1, (s.clock.elapsedTime - glide.current.start) / GLIDE_S)
    g.position.lerpVectors(origin, target, smoothstep(t))
    last.copy(g.position)
    const el = mark.current
    if (el) {
      const p = projectToScreen(g, origin0, s.camera, s.size)
      moveTo(el, p.x, p.y)
    }
    // Rendering is on demand: keep asking for frames until the glide lands.
    if (t < 1) s.invalidate()
  })

  return <group ref={group} />
}

/**
 * The agent's pointer over the canvas, after SolidCraft's agent_cursor: arrow with a white
 * outline, name tag at (+15, +18), what it is doing at (+15, +42) and a click ripple per focus.
 * {@link AgentCursor} moves it; `visible` fades it while the agent is idle.
 */
export function AgentCursorMark({
  focus,
  doing,
  visible,
  ref,
}: {
  focus: AgentFocus
  /** What the agent is doing, in words: "adding a fixture on hole1" (lib/agent-phrase). */
  doing: string
  visible: boolean
  ref?: Ref<HTMLDivElement>
}) {
  return (
    <div ref={ref} className="pointer-events-none absolute top-0 left-0 z-10" aria-hidden>
      <div
        className={`relative transition-opacity duration-200 ${visible ? "opacity-100" : "opacity-0"}`}
      >
        <span key={focus.seq} className="absolute top-0 left-0 block size-0">
          <span className="absolute top-0 left-0 size-14 animate-[ripple_600ms_var(--ease-out)_forwards] rounded-full border-solid border-agent opacity-0" />
        </span>
        <svg
          width="16"
          height="22"
          viewBox="-1.5 -1.5 16 23"
          className="absolute top-0 left-0 drop-shadow-[0_1px_2px_rgb(0_0_0/0.4)]"
        >
          <polygon
            points="0,0 0,17 4.5,13 7.5,20 10.5,18.8 7.5,12 13,12"
            fill="var(--agent)"
            stroke="white"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
        <span className="absolute top-[18px] left-[15px] rounded-[4px] bg-agent px-[5px] py-[2px] text-caption leading-none font-medium whitespace-nowrap text-on-agent">
          {focus.author.name}
        </span>
        <span className="absolute top-[42px] left-[15px] rounded-[4px] bg-overlay px-1.5 py-[3px] text-caption leading-none whitespace-nowrap text-text shadow-[var(--shadow-pop)]">
          {doing}
        </span>
      </div>
    </div>
  )
}
