import { useThree } from "@react-three/fiber"
import { useEffect, useMemo, type RefObject } from "react"
import { BufferAttribute, BufferGeometry, DoubleSide, Vector2, Vector3 } from "three"
import type { FaceId, Vec3 } from "@loadpath/contracts"
import { useUi } from "../../state/ui-store"
import { useViewMenu } from "../../state/view-menu"
import { facesAlong, PART_MESH, PICK_TABLES } from "./face-picks"
import { projectToScreen } from "./frame"
import type { DrawnSurface } from "./scene-data"

/** What the DOM around the canvas can ask of the scene. Pixels are from the canvas's corner. */
export interface PickerApi {
  /** Every face under a pixel, nearest first; none over empty space. */
  readonly facesAt: (x: number, y: number) => FaceId[]
  /** Where a model point is drawn, or null off screen. */
  readonly screenOf: (at: Vec3) => { readonly x: number; readonly y: number } | null
}

/**
 * Inside the Canvas: answers `PickerApi` for the right-click menu and Select Other. The raycast
 * keeps every hit, not only the nearest a click gets, so faces behind faces can be reached.
 */
export function FacePicker({ apiRef }: { apiRef: RefObject<PickerApi | null> }) {
  const camera = useThree((s) => s.camera)
  const scene = useThree((s) => s.scene)
  const raycaster = useThree((s) => s.raycaster)
  const size = useThree((s) => s.size)
  useEffect(() => {
    apiRef.current = {
      facesAt: (x, y) => {
        const mesh = scene.getObjectByName(PART_MESH)
        const table = mesh === undefined ? undefined : PICK_TABLES.get(mesh)
        if (mesh === undefined || table === undefined) return []
        const ndc = new Vector2((x / size.width) * 2 - 1, -(y / size.height) * 2 + 1)
        raycaster.setFromCamera(ndc, camera)
        return facesAlong(raycaster.intersectObject(mesh, false), table)
      },
      screenOf: (at) => {
        const mesh = scene.getObjectByName(PART_MESH)
        if (mesh === undefined) return null
        const p = projectToScreen(mesh, new Vector3(...at), camera, size)
        const inside = p.x >= 0 && p.y >= 0 && p.x <= size.width && p.y <= size.height
        return p.visible && inside ? { x: p.x, y: p.y } : null
      },
    }
    return () => {
      apiRef.current = null
    }
  }, [apiRef, camera, scene, raycaster, size])
  return null
}

/**
 * The face a Select Other row is showing, or the faces of a proposed change pointed at, drawn through the part in the selection colour, so a
 * hole's inside or a back face is seen before it is picked. Inside the model group.
 */
export function FaceXray({
  surface,
  byFace,
  color,
}: {
  surface: DrawnSurface
  byFace: ReadonlyMap<FaceId, readonly number[]>
  color: string
}) {
  const other = useViewMenu((s) => s.xray)
  const pointed = useUi((s) => s.pointed)
  const invalidate = useThree((s) => s.invalidate)
  const geometry = useMemo(() => {
    const faces = other === null ? (pointed?.faces ?? []) : [other]
    const triangles = faces.flatMap((f) => byFace.get(f) ?? [])
    if (triangles.length === 0) return null
    const out = new Float32Array(triangles.length * 9)
    triangles.forEach((t, i) => {
      for (let k = 0; k < 3; k++) {
        const v = surface.indices[t * 3 + k] ?? 0
        for (let c = 0; c < 3; c++) out[i * 9 + k * 3 + c] = surface.positions[v * 3 + c] ?? 0
      }
    })
    const g = new BufferGeometry()
    g.setAttribute("position", new BufferAttribute(out, 3))
    return g
  }, [other, pointed, byFace, surface])
  useEffect(() => {
    invalidate()
    return () => geometry?.dispose()
  }, [geometry, invalidate])
  if (geometry === null) return null
  return (
    <mesh geometry={geometry} renderOrder={20} raycast={() => null}>
      <meshBasicMaterial
        color={color}
        transparent
        opacity={0.55}
        depthTest={false}
        depthWrite={false}
        side={DoubleSide}
      />
    </mesh>
  )
}
