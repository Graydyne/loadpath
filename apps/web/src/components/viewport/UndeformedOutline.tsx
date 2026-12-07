import { useThree } from "@react-three/fiber"
import { useEffect, useMemo, useState } from "react"
import {
  buildEdgeGeometry,
  createEdgeMaterial,
  setEdgeClip,
  setEdgeColor,
  type EdgeMaterial,
} from "@loadpath/viewport/three"
import type { ClipPlane } from "@loadpath/viewport"

/**
 * The part's CAD edges where they were before it deformed, drawn over the deformed shape and
 * never hidden by it: the same outline the PNG renderer draws (headless render.ts).
 */
export function UndeformedOutline({
  outlines,
  color,
  clip,
}: {
  outlines: readonly Float32Array[]
  color: string
  clip: ClipPlane | null
}) {
  const geometry = useMemo(() => buildEdgeGeometry({ polylines: outlines }), [outlines])
  const invalidate = useThree((s) => s.invalidate)
  const [material] = useState<EdgeMaterial>(() => {
    const m = createEdgeMaterial(color)
    m.depthTest = false
    m.uniforms.uOpacity.value = 0.6
    return m
  })
  useEffect(() => () => geometry.dispose(), [geometry])
  useEffect(() => () => material.dispose(), [material])
  useEffect(() => {
    setEdgeColor(material, color)
    setEdgeClip(material, clip)
    invalidate()
  }, [material, color, clip, invalidate])
  return <lineSegments geometry={geometry} material={material} renderOrder={3} />
}
