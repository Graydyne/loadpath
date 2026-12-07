import { GizmoHelper, useGizmoContext } from "@react-three/drei"
import { type ThreeEvent, useThree } from "@react-three/fiber"
import { useEffect, useMemo, useState } from "react"
import { BoxGeometry, CanvasTexture, EdgesGeometry, SRGBColorSpace, Vector3 } from "three"
import { VIEW_CUBE_HALF } from "../../lib/panels"
import type { ViewportColors } from "./theme-colors"
import { CUBE_FACES, CUBE_SHADE, shaded } from "./view-cube-look"

/** The cube's edge in px; its corners stay inside the well at any angle (√3 · 21 < 40). */
const CUBE = 42
/** Edge and corner handles: where they sit on a unit cube and how big they are. */
const AT = 0.38
const unit = (xyz: readonly number[]) => new Vector3(...xyz).multiplyScalar(AT)
const CORNERS = [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => [x, y, z])))
const EDGES = [
  [1, 1, 0],
  [1, 0, 1],
  [1, 0, -1],
  [1, -1, 0],
  [0, 1, 1],
  [0, 1, -1],
  [0, -1, 1],
  [0, -1, -1],
  [-1, 1, 0],
  [-1, 0, 1],
  [-1, 0, -1],
  [-1, -1, 0],
]
const FONT = "600 24px 'Inter Variable', Inter, system-ui, sans-serif"

/** One face's picture: its shaded colour, a border and its name. */
function faceTexture(face: (typeof CUBE_FACES)[number], colors: ViewportColors["cube"]) {
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = 128
  const g = canvas.getContext("2d")
  if (g) {
    g.fillStyle = shaded(colors.face, CUBE_SHADE[face])
    g.fillRect(0, 0, 128, 128)
    g.strokeStyle = colors.line
    g.lineWidth = 6
    g.strokeRect(0, 0, 128, 128)
    g.font = FONT
    g.textAlign = "center"
    g.textBaseline = "middle"
    g.fillStyle = colors.ink
    g.fillText(face.toUpperCase(), 64, 66)
  }
  const t = new CanvasTexture(canvas)
  t.colorSpace = SRGBColorSpace
  return t
}

function Handle({
  at,
  size,
  hover,
}: {
  at: readonly number[]
  size: readonly [number, number, number]
  hover: string
}) {
  const { tweenCamera } = useGizmoContext()
  const [on, setOn] = useState(false)
  const position = useMemo(() => unit(at), [at])
  return (
    <mesh
      position={position}
      onPointerOver={(e) => (e.stopPropagation(), setOn(true))}
      onPointerOut={(e) => (e.stopPropagation(), setOn(false))}
      onClick={(e) => (e.stopPropagation(), tweenCamera(position))}
    >
      <boxGeometry args={size} />
      <meshBasicMaterial color={hover} transparent opacity={0.75} visible={on} depthTest={false} />
    </mesh>
  )
}

function Cube({ colors }: { colors: ViewportColors["cube"] }) {
  const { tweenCamera } = useGizmoContext()
  const gl = useThree((s) => s.gl)
  const [hover, setHover] = useState<number | null>(null)
  const textures = useMemo(() => CUBE_FACES.map((f) => faceTexture(f, colors)), [colors])
  useEffect(() => () => textures.forEach((t) => t.dispose()), [textures])
  const edges = useMemo(() => new EdgesGeometry(new BoxGeometry(1.002, 1.002, 1.002)), [])
  useEffect(() => () => edges.dispose(), [edges])
  const anisotropy = gl.capabilities.getMaxAnisotropy() || 1
  return (
    <group scale={CUBE}>
      <mesh
        onPointerMove={(e: ThreeEvent<PointerEvent>) => {
          e.stopPropagation()
          setHover(Math.floor((e.faceIndex ?? 0) / 2))
        }}
        onPointerOut={(e) => (e.stopPropagation(), setHover(null))}
        onClick={(e) => {
          e.stopPropagation()
          if (e.face) tweenCamera(e.face.normal)
        }}
      >
        <boxGeometry />
        {textures.map((map, i) => (
          <meshBasicMaterial
            key={i}
            attach={`material-${i}`}
            map={map}
            map-anisotropy={anisotropy}
            color={hover === i ? colors.hover : "#ffffff"}
          />
        ))}
      </mesh>
      <lineSegments geometry={edges}>
        <lineBasicMaterial color={colors.line} />
      </lineSegments>
      {EDGES.map((at, i) => (
        <Handle
          key={`e${i}`}
          at={at}
          size={at.map((a) => (a === 0 ? 0.52 : 0.26)) as [number, number, number]}
          hover={colors.hover}
        />
      ))}
      {CORNERS.map((at, i) => (
        <Handle key={`c${i}`} at={at} size={[0.26, 0.26, 0.26]} hover={colors.hover} />
      ))}
    </group>
  )
}

/**
 * SolidWorks' view cube, top right of the canvas: click a face, edge or corner to look along it.
 * It sits in a round well of its own, so the grid never runs behind or through it, and its faces
 * are shaded (top lightest) so it reads as a cube. `margin` places it clear of the right dock,
 * always the same, so it never jumps when a panel opens.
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
      {/* A sphere reads as the same disc from every side the gizmo turns to; drawn first, behind. */}
      <mesh renderOrder={-1}>
        <sphereGeometry args={[VIEW_CUBE_HALF - 6, 48, 24]} />
        <meshBasicMaterial color={colors.well} depthWrite={false} />
      </mesh>
      <Cube colors={colors} />
    </GizmoHelper>
  )
}
