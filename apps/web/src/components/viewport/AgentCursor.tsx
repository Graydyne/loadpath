import { authorName } from "@loadpath/contracts"
import { useThree } from "@react-three/fiber"
import { useEffect, useMemo, useRef, useState, type Ref } from "react"
import { Vector3 } from "three"
import type { Vec3 } from "@loadpath/viewport/three"
import type { AgentFocus } from "../../state/session-store"
import { glideAt } from "./frame"

/** Where the agent's pointer is this frame (model space), and whether its glide is still going. */
export type AgentGlide = (seconds: number) => { readonly at: Vector3; readonly moving: boolean }

/**
 * The agent's pointer gliding to `at` (`glideAt`: 0.45 s smoothstep from wherever it was, at once under reduced motion) each time the
 * focus changes. Inside the Canvas; {@link CalloutProjector} advances it in the same frame as the
 * callouts, so the agent's words and the callouts are laid out together and never overlap.
 */
export function useAgentGlide(focus: AgentFocus | null, at: Vec3 | null): AgentGlide | null {
  const invalidate = useThree((s) => s.invalidate)
  const clock = useThree((s) => s.clock)
  // Scratch vectors live for the component's lifetime; the frame loop only copies into them.
  const [origin] = useState(() => new Vector3())
  const [current] = useState(() => new Vector3())
  const [target] = useState(() => new Vector3())
  const glide = useRef<{ start: number } | null>(null)
  const [ax, ay, az] = at ?? [0, 0, 0]
  const seq = focus?.seq ?? null

  // A new focus starts a glide from wherever the cursor is; one frame starts the loop.
  useEffect(() => {
    if (seq === null) {
      glide.current = null
      return
    }
    origin.copy(glide.current ? current : target.set(ax, ay, az))
    target.set(ax, ay, az)
    glide.current = { start: clock.getElapsedTime() }
    invalidate()
  }, [seq, ax, ay, az, origin, current, target, clock, invalidate])

  return useMemo(
    () =>
      seq === null || at === null
        ? null
        : (seconds: number) => {
            const g = glide.current
            const t = g ? glideAt(seconds - g.start) : 1
            current.lerpVectors(origin, target, t)
            return { at: current, moving: t < 1 }
          },
    [seq, at, origin, current, target],
  )
}

/**
 * The agent's pointer over the canvas, after SolidCraft's agent_cursor: arrow with a white
 * outline, its name and what it is doing below and to the right (+15, +18), and a click ripple per
 * focus. {@link CalloutProjector} moves it and lays out the words with the callouts (lib/label-
 * layout), flipping them to another side of the pointer through `data-x`/`data-y`; `visible` fades
 * it while the agent is idle.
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
    <div ref={ref} className="group pointer-events-none absolute top-0 left-0 z-10" aria-hidden>
      <div
        className={`relative transition-opacity duration-(--duration-fade) ${visible ? "opacity-100" : "opacity-0"}`}
      >
        <span key={focus.seq} className="absolute top-0 left-0 block size-0">
          <span className="absolute top-0 left-0 size-14 animate-ripple rounded-full border-solid border-agent opacity-0" />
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
        {/* Offsets match AGENT in lib/label-layout. */}
        <span
          data-agent-tags
          className="absolute top-[18px] left-[15px] flex flex-col items-start gap-[7px] group-data-[x=w]:right-[6px] group-data-[x=w]:left-auto group-data-[x=w]:items-end group-data-[y=n]:top-auto group-data-[y=n]:bottom-[6px]"
        >
          <span className="rounded-[4px] bg-agent px-[5px] py-[2px] text-caption leading-none font-medium whitespace-nowrap text-on-agent">
            {authorName(focus.author)}
          </span>
          {/* Two lines at most, not one long line that runs under a panel. */}
          <span className="w-max max-w-[280px] rounded-[4px] bg-overlay px-1.5 py-[3px] text-caption leading-tight text-pretty text-text shadow-[var(--shadow-pop)]">
            {doing}
          </span>
        </span>
      </div>
    </div>
  )
}
