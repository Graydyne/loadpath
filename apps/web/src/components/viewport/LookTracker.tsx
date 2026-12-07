import { useFrame } from "@react-three/fiber"
import { useRef } from "react"
import { type Group, Quaternion, Vector3 } from "three"
import { setViewLook } from "../../lib/view-look"

const look = new Vector3()
const turn = new Quaternion()

/**
 * Keeps `viewLook` (lib/view-look) current: the camera's direction in the model's own
 * coordinates (this group sits inside the model's turns), read on every drawn frame.
 */
export function LookTracker() {
  const ref = useRef<Group>(null)
  useFrame(({ camera }) => {
    const g = ref.current
    if (g === null) return
    camera.getWorldDirection(look)
    look.applyQuaternion(g.getWorldQuaternion(turn).invert())
    setViewLook([look.x, look.y, look.z])
  })
  return <group ref={ref} />
}
