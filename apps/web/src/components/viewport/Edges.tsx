import { useFrame, useThree } from "@react-three/fiber"
import { useEffect, useMemo, useState } from "react"
import {
  buildEdgeGeometry,
  createEdgeMaterial,
  setEdgeClip,
  setEdgeColor,
  setEdgeDeform,
  writeEdgeDisplacement,
  type EdgeMaterial,
} from "@loadpath/viewport/three"
import type { ClipPlane } from "@loadpath/viewport"
import { displacementOf, type ResultScene } from "../../state/scene-loader"
import { deformAt } from "./frame"

/** CAD feature edges; they follow the deformed shape by borrowing the nearest node's displacement. */
export function Edges({
  outlines,
  result,
  color,
  deform,
  animate,
  clip,
}: {
  /** Face-boundary polylines of the part (where two CAD faces meet). */
  outlines: readonly Float32Array[]
  result: ResultScene | null
  color: string
  deform: number
  animate: boolean
  /** A section: edges on the removed side are not drawn. */
  clip: ClipPlane | null
}) {
  const geometry = useMemo(() => buildEdgeGeometry({ polylines: outlines }), [outlines])
  const invalidate = useThree((s) => s.invalidate)
  const clock = useThree((s) => s.clock)
  // Owned by this component: created with the first colour, recoloured in place afterwards.
  const [material] = useState<EdgeMaterial>(() => createEdgeMaterial(color))
  useEffect(() => () => geometry.dispose(), [geometry])
  useEffect(() => () => material.dispose(), [material])
  useEffect(() => {
    setEdgeColor(material, color)
    invalidate()
  }, [material, color, invalidate])
  useEffect(() => {
    const shift = displacementOf(result)
    if (result && shift) writeEdgeDisplacement(geometry, result.surface.positions, shift)
    invalidate()
  }, [geometry, result, invalidate])
  useEffect(() => {
    setEdgeDeform(material, result ? deformAt(clock.getElapsedTime(), deform, animate) : 0)
    invalidate()
  }, [material, result, deform, animate, clock, invalidate])
  useEffect(() => {
    setEdgeClip(material, clip)
    invalidate()
  }, [material, clip, invalidate])
  useFrame((s) => {
    setEdgeDeform(material, result ? deformAt(s.clock.elapsedTime, deform, animate) : 0)
  })
  return <lineSegments geometry={geometry} material={material} renderOrder={2} />
}
