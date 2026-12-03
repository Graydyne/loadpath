import { useFrame } from "@react-three/fiber"
import { useRef, useState, type RefObject } from "react"
import { Quaternion, Vector3 } from "three"

// Model axes in world space (model Z-up, world Y-up).
const AXES = [
  { label: "X", world: new Vector3(1, 0, 0) },
  { label: "Y", world: new Vector3(0, 0, -1) },
  { label: "Z", world: new Vector3(0, 1, 0) },
] as const

const R = 26

/**
 * Inside the Canvas: project the model axes with the camera rotation and move the SVG. Runs only
 * when the canvas renders a frame (on demand), so an idle view touches no DOM.
 */
export function TriadDriver({ svg }: { svg: RefObject<SVGSVGElement | null> }) {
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
    AXES.forEach((a, i) => {
      v.copy(a.world).applyQuaternion(inv)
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

/** Bottom-left reference triad in model axes (Z up). */
export function Triad({
  svg,
  colors,
}: {
  svg: RefObject<SVGSVGElement | null>
  colors: readonly [string, string, string]
}) {
  return (
    <svg
      ref={svg}
      width="64"
      height="64"
      viewBox="0 0 64 64"
      className="pointer-events-none absolute bottom-2 left-2"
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
