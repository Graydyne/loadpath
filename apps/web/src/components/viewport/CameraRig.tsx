import { useThree } from "@react-three/fiber"
import { useEffect } from "react"
import { Vector3, type OrthographicCamera } from "three"
import type { Vec3 } from "@loadpath/viewport/three"
import { useUi, type StandardView } from "../../state/ui-store"
import { modelToWorld } from "./scene-data"

/** The part of drei's OrbitControls the rig uses. */
interface Controls {
  readonly target: Vector3
  update(): void
}

// World is Y-up (model Z-up, rotated). Directions point from the target to the camera.
const VIEW_DIR: Record<StandardView, Vec3> = {
  front: [0, 0, 1],
  back: [0, 0, -1],
  left: [-1, 0, 0],
  right: [1, 0, 0],
  top: [0, 1, 0],
  bottom: [0, -1, 0],
  iso: [1, 0.8, 1],
}

/**
 * The camera's up vector for a view direction of any length: world Y, except straight down or up
 * (top and bottom views), where it is the model's Y so the part does not spin about the axis.
 */
export function viewUp(dir: Vector3): Vector3 {
  const y = dir.clone().normalize().y
  return Math.abs(y) > 0.99 ? new Vector3(0, 0, y > 0 ? -1 : 1) : new Vector3(0, 1, 0)
}

/** Standard views, fit (F) and "show me this point" requests from the UI store. */
export function CameraRig({ center, radius }: { center: Vec3; radius: number }) {
  const camera = useThree((s) => s.camera) as OrthographicCamera
  const controls = useThree((s) => s.controls) as unknown as Controls | null
  const get = useThree((s) => s.get)
  const invalidate = useThree((s) => s.invalidate)

  useEffect(() => {
    const c = new Vector3(...modelToWorld(center))
    const place = (dir: Vector3, target: Vector3, zoomScale = 1) => {
      camera.up.copy(viewUp(dir))
      camera.position.copy(target).addScaledVector(dir.normalize(), radius * 6)
      camera.lookAt(target)
      const size = get().size
      camera.zoom = (Math.min(size.width, size.height) / (2 * radius * 1.18)) * zoomScale
      camera.updateProjectionMatrix()
      if (controls) {
        controls.target.copy(target)
        controls.update()
      }
      // The camera moved outside React; the canvas renders on demand.
      invalidate()
    }
    const apply = (view: StandardView | "fit") => {
      if (view === "fit") {
        const target = controls?.target ?? c
        const dir = camera.position.clone().sub(target)
        place(dir.lengthSq() > 0 ? dir : new Vector3(...VIEW_DIR.iso), c)
      } else place(new Vector3(...VIEW_DIR[view]), c)
    }
    apply(useUi.getState().viewRequest.view === "fit" ? "fit" : useUi.getState().viewRequest.view)
    return useUi.subscribe((s, p) => {
      if (s.viewRequest.seq !== p.viewRequest.seq) apply(s.viewRequest.view)
      if (s.focusRequest && s.focusRequest.seq !== p.focusRequest?.seq) {
        const t = new Vector3(...modelToWorld(s.focusRequest.at))
        const dir = camera.position.clone().sub(controls?.target ?? c)
        place(dir, t, 2.2)
      }
    })
    // Re-fits when the part changes (center is memoised per tessellation), not on every resize.
  }, [camera, controls, get, invalidate, center, radius])

  return null
}
