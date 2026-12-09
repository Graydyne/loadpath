import { useMemo } from "react"
import type { ClipPlane } from "@loadpath/viewport"
import type { ResultScene } from "../../state/scene-loader"
import { useUi } from "../../state/ui-store"
import { Edges } from "./Edges"
import { type DrawnSurface, faceOutlines } from "./scene-data"

/**
 * The outline of the body whose tree row is hovered (assemblies spec 01 §8): its faces' edges in
 * the preview colour, over the part's own edges, following the deformed shape like them.
 */
export function BodyOutline({
  surface,
  color,
  ...edges
}: {
  surface: DrawnSurface
  color: string
  result: ResultScene | null
  deform: number
  animate: boolean
  clip: ClipPlane | null
}) {
  const faces = useUi((s) => s.outline)
  const outlines = useMemo(
    () => (faces.length === 0 ? [] : faceOutlines(surface, new Set(faces))),
    [surface, faces],
  )
  if (outlines.length === 0) return null
  return <Edges outlines={outlines} color={color} {...edges} />
}
