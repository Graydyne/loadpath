import { GizmoHelper, GizmoViewcube } from "@react-three/drei"
import type { ViewportColors } from "./theme-colors"

/**
 * SolidWorks' view cube, top right of the canvas: click a face, edge or corner to look along it.
 * `margin` keeps it clear of the right dock. Keyed by its colours: the cube paints its face
 * labels into textures once, on mount, so a theme change must remount it.
 */
export function ViewCube({
  colors,
  margin,
}: {
  colors: ViewportColors["cube"]
  margin: [number, number]
}) {
  return (
    <GizmoHelper alignment="top-right" margin={margin}>
      <GizmoViewcube
        key={`${colors.face}${colors.ink}${colors.line}`}
        color={colors.face}
        textColor={colors.ink}
        strokeColor={colors.line}
        hoverColor={colors.hover}
        opacity={1}
      />
    </GizmoHelper>
  )
}
