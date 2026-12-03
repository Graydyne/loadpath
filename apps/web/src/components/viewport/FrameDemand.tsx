import { useFrame } from "@react-three/fiber"

/**
 * The canvas renders on demand. While `active` (deformation loop, agent glide and pulse), each
 * frame asks for the next one; when it turns false the loop stops after one more frame.
 */
export function FrameDemand({ active }: { active: boolean }) {
  useFrame((s) => {
    if (active) s.invalidate()
  })
  return null
}
