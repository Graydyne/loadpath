import { useFrame, useThree } from "@react-three/fiber"
import { useEffect, useState } from "react"
import { type OrthographicCamera, Vector3 } from "three"
import { GRID_WIDTH_CSS, groundGrid } from "@loadpath/viewport"
import {
  createGridMaterial,
  gridGeometry,
  setGridColors,
  setGridFrame,
  type GridMaterial,
} from "@loadpath/viewport/three"
import { gridViewOf } from "./grid-view"

/**
 * The ground grid at model z = `floor`, inside the model group. Its spacing follows the zoom and
 * it fades out from the middle of the view (`groundGrid`); drawn under the part from every side.
 */
export function GroundGrid({
  floor,
  minor,
  major,
}: {
  floor: number
  minor: string
  major: string
}) {
  const [geometry] = useState(gridGeometry)
  const [material] = useState<GridMaterial>(() => createGridMaterial(minor, major))
  const invalidate = useThree((s) => s.invalidate)
  useEffect(() => () => geometry.dispose(), [geometry])
  useEffect(() => () => material.dispose(), [material])
  useEffect(() => {
    setGridColors(material, minor, major)
    invalidate()
  }, [material, minor, major, invalidate])
  useFrame((s) => {
    const controls = s.controls as unknown as { target?: Vector3 } | null
    const target = controls?.target ?? new Vector3()
    const frame = groundGrid(gridViewOf(s.camera as OrthographicCamera, target, floor))
    const dpr = s.gl.getPixelRatio()
    setGridFrame(material, frame, {
      minor: GRID_WIDTH_CSS.minor * dpr,
      major: GRID_WIDTH_CSS.major * dpr,
    })
  })
  return (
    // Never picked: the pointer means the part, and the shader places this square, not its geometry.
    <mesh
      geometry={geometry}
      material={material}
      renderOrder={-1}
      frustumCulled={false}
      raycast={() => null}
    />
  )
}
