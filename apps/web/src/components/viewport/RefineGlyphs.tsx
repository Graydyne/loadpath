import { useThree } from "@react-three/fiber"
import { useEffect, useMemo } from "react"
import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  LineBasicMaterial,
  MeshBasicMaterial,
} from "three"
import type { FaceId } from "@loadpath/contracts"
import { refineShapes } from "../../lib/refine-glyphs"
import type { RefineView } from "../../lib/study-view"
import type { DrawnSurface } from "./scene-data"

/** Points on a unit circle in the plane of axes `a` and `b`, as a closed line. */
const SEGMENTS = 64
function circle(a: 0 | 1 | 2, b: 0 | 1 | 2): BufferGeometry {
  const p = new Float32Array(SEGMENTS * 3)
  for (let i = 0; i < SEGMENTS; i++) {
    const t = (i / SEGMENTS) * Math.PI * 2
    p[i * 3 + a] = Math.cos(t)
    p[i * 3 + b] = Math.sin(t)
  }
  return new BufferGeometry().setAttribute("position", new BufferAttribute(p, 3))
}

/**
 * Mesh controls on the part: a refinement on faces tints them, one inside a ball draws the ball's
 * outline (three great circles, so it reads as a sphere from any side). A draft is opaque-er, in
 * the selection colour the panel's faces use.
 */
export function RefineGlyphs({
  surface,
  byFace,
  refinements,
  color,
  draft = false,
}: {
  surface: DrawnSurface
  byFace: Map<FaceId, number[]>
  refinements: readonly RefineView[]
  color: string
  /** The open Mesh Control panel's draft, not yet applied. */
  draft?: boolean
}) {
  const shapes = useMemo(
    () => refineShapes(refinements, surface, byFace),
    [refinements, surface, byFace],
  )
  const tint = useMemo(() => {
    const g = new BufferGeometry()
    g.setAttribute("position", new BufferAttribute(shapes.tint, 3))
    return g
  }, [shapes])
  const rings = useMemo(() => [circle(0, 1), circle(1, 2), circle(0, 2)], [])
  const fill = useMemo(
    () =>
      new MeshBasicMaterial({
        transparent: true,
        opacity: draft ? 0.5 : 0.32,
        depthWrite: false,
        side: DoubleSide,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      }),
    [draft],
  )
  const line = useMemo(() => new LineBasicMaterial({ transparent: true, opacity: 0.9 }), [])
  const invalidate = useThree((s) => s.invalidate)
  useEffect(() => {
    fill.color.set(color)
    line.color.set(color)
    invalidate()
  }, [fill, line, color, invalidate])
  useEffect(() => () => tint.dispose(), [tint])
  useEffect(
    () => () => {
      for (const r of rings) r.dispose()
      fill.dispose()
      line.dispose()
    },
    [rings, fill, line],
  )

  return (
    <group>
      {shapes.tint.length > 0 ? (
        <mesh geometry={tint} material={fill} raycast={() => null} renderOrder={2} />
      ) : null}
      {shapes.balls.flatMap((ball, i) =>
        rings.map((ring, k) => (
          <lineLoop
            key={`${i}-${k}`}
            geometry={ring}
            material={line}
            position={[...ball.center]}
            scale={ball.radius}
            raycast={() => null}
            renderOrder={3}
          />
        )),
      )}
    </group>
  )
}
