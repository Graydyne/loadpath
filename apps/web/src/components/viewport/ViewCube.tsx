import { GizmoHelper, GizmoViewcube } from "@react-three/drei"
import type { ViewportColors } from "./theme-colors"

/**
 * SolidWorks' view cube, top right of the canvas: click a face, edge or corner to look along it.
 * `margin` places it clear of the right dock, always the same, so it never jumps when a panel opens. Keyed by its colours: the cube paints its face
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
        // drei's default 20px sans read small and thin on the foreshortened top face.
        font="600 26px 'Inter Variable', Inter, system-ui, sans-serif"
      />
    </GizmoHelper>
  )
}
