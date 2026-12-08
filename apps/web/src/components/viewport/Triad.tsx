import { useFrame } from "@react-three/fiber"
import { useMemo, useRef, useState, type RefObject } from "react"
import { Quaternion, Vector3 } from "three"
import type { UpAxis } from "@loadpath/contracts"
import { type OverlayLayout, TRIAD_SIZE, triadBottom } from "../../lib/panels"
import { modelToWorldUp } from "../../lib/up-frame"

const AXES = [
  { label: "X", model: [1, 0, 0] },
  { label: "Y", model: [0, 1, 0] },
  { label: "Z", model: [0, 0, 1] },
] as const

/** The model's axes in world space: they always name the file's own X, Y and Z. */
const worldAxes = (up: UpAxis) => AXES.map((a) => new Vector3(...modelToWorldUp(up, a.model)))

const R = 26

/**
 * Inside the Canvas: project the model axes with the camera rotation and move the SVG. Runs only
 * when the canvas renders a frame (on demand), so an idle view touches no DOM.
 */
export function TriadDriver({
  svg,
  up,
}: {
  svg: RefObject<SVGSVGElement | null>
  /** Which model axis the view treats as up. */
  up: UpAxis
}) {
  const axes = useMemo(() => worldAxes(up), [up])
  const [inv] = useState(() => new Quaternion())
  const [v] = useState(() => new Vector3())
  const nodes = useRef<{ lines: NodeListOf<SVGLineElement>; labels: NodeListOf<SVGTextElement> }>(
    null,
  )
  useFrame(({ camera }) => {
    const root = svg.current
    if (!root) return
    nodes.current ??= {
      lines: root.querySelectorAll("line"),
      labels: root.querySelectorAll("text"),
    }
    const { lines, labels } = nodes.current
    inv.copy(camera.quaternion).invert()
    axes.forEach((world, i) => {
      v.copy(world).applyQuaternion(inv)
      const line = lines[i]
      const label = labels[i]
      line?.setAttribute("x2", (32 + v.x * R).toFixed(1))
      line?.setAttribute("y2", (32 - v.y * R).toFixed(1))
      line?.setAttribute("opacity", v.z < -0.2 ? "0.45" : "1")
      label?.setAttribute("x", (32 + v.x * (R + 8)).toFixed(1))
      label?.setAttribute("y", (32 - v.y * (R + 8) + 3.5).toFixed(1))
    })
  })
  return null
}

/**
 * Bottom-left reference triad in the model's own axes, whichever is up; above the view bar when
 * that spans the canvas (lib/panels `triadBottom`). data-floating: the design rules keep it apart
 * from every other floating layer.
 */
export function Triad({
  svg,
  colors,
  layout,
}: {
  svg: RefObject<SVGSVGElement | null>
  colors: readonly [string, string, string]
  layout: OverlayLayout
}) {
  return (
    <svg
      ref={svg}
      width={TRIAD_SIZE}
      height={TRIAD_SIZE}
      viewBox="0 0 64 64"
      data-floating
      style={{ bottom: triadBottom(layout) }}
      className="pointer-events-none absolute left-2"
      role="img"
      aria-label="Axes: X red, Y green, Z blue"
    >
      {AXES.map((a, i) => (
        <line
          key={a.label}
          x1="32"
          y1="32"
          x2="32"
          y2="32"
          stroke={colors[i]}
          strokeWidth="2"
          strokeLinecap="round"
        />
      ))}
      {AXES.map((a, i) => (
        <text
          key={a.label}
          textAnchor="middle"
          fontSize="10"
          fontWeight="600"
          fill={colors[i]}
          className="font-mono"
        >
          {a.label}
        </text>
      ))}
      <circle cx="32" cy="32" r="2" fill="var(--text-dim)" />
    </svg>
  )
}
