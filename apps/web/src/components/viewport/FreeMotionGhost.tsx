import { useFrame, useThree } from "@react-three/fiber"
import { useEffect, useMemo, useRef } from "react"
import {
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  type Group,
  Matrix4,
  MeshBasicMaterial,
  TubeGeometry,
  Vector3,
} from "three"
import type { FreeMotion } from "@loadpath/contracts"
import { motionMarks, motionPose, VIEWPORT_TOKENS } from "@loadpath/viewport"
import { createArrowGeometry, glyphMatrix, type Vec3 } from "@loadpath/viewport/three"
import { useSession } from "../../state/session-store"
import { useUi } from "../../state/ui-store"
import type { DrawnSurface } from "./scene-data"

const reducedMotion = () =>
  typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches

/** One swing out and back, in seconds. */
const PERIOD = 1.8
/** How see-through the moved ghost of the part is. */
const GHOST_OPACITY = 0.22

/** How far along its motion the ghost is at a time: eased out and back, or still when asked. */
const amountAt = (seconds: number): number =>
  reducedMotion() ? 1 : 0.5 - 0.5 * Math.cos((seconds * 2 * Math.PI) / PERIOD)

const poseMatrix = (pose: readonly number[], out: Matrix4): Matrix4 => {
  const [a = 1, b = 0, c = 0, d = 0, e = 0, f = 1, g = 0, h = 0, i = 0, j = 0, k = 1, l = 0] = pose
  return out.set(a, b, c, d, e, f, g, h, i, j, k, l, 0, 0, 0, 1)
}

/**
 * How an under-held part would move, while its problem row is hovered or focused: a see-through
 * ghost of the part slid along each free direction, or swung about each free axis, with an arrow
 * or an arc showing the way. Drawn in the fail colour, since the setup cannot run like this.
 * Moves only while shown and stays still under reduced motion; asks for frames only then.
 */
export function FreeMotionGhost({
  surface,
  diagonal,
  centre,
}: {
  surface: DrawnSurface
  diagonal: number
  centre: Vec3
}) {
  const asked = useUi((s) => s.motions)
  const theme = useUi((s) => s.theme)
  // A row that went away with its problem (fixed by the user or an agent) shows nothing.
  const stillFree = useSession(
    (s) => s.snapshot?.problems.some((p) => p.code === "UnderConstrained") ?? false,
  )
  const motions: readonly FreeMotion[] = asked !== null && stillFree ? asked : []
  if (motions.length === 0) return null
  return (
    <Shown
      motions={motions}
      surface={surface}
      diagonal={diagonal}
      centre={centre}
      color={VIEWPORT_TOKENS[theme].fail}
    />
  )
}

function Shown({
  motions,
  surface,
  diagonal,
  centre,
  color,
}: {
  motions: readonly FreeMotion[]
  surface: DrawnSurface
  diagonal: number
  centre: Vec3
  color: string
}) {
  const invalidate = useThree((s) => s.invalidate)
  const part = useMemo(() => ({ centre, diagonal }), [centre, diagonal])
  const ghostGeometry = useMemo(() => {
    const g = new BufferGeometry()
    g.setAttribute("position", new BufferAttribute(surface.positions, 3))
    g.setIndex(new BufferAttribute(surface.indices, 1))
    return g
  }, [surface])
  const ghostMat = useMemo(
    () => new MeshBasicMaterial({ transparent: true, opacity: GHOST_OPACITY, depthWrite: false }),
    [],
  )
  const markMat = useMemo(() => new MeshBasicMaterial(), [])
  const arrow = useMemo(() => createArrowGeometry(1, 0.32, 0.035), [])
  const marks = useMemo(() => motionMarks(motions, part), [motions, part])
  const arcs = useMemo(
    () =>
      marks.map((m) =>
        m.motion.kind === "turn"
          ? new TubeGeometry(
              new CatmullRomCurve3(m.path.map((p) => new Vector3(p[0], p[1], p[2]))),
              64,
              diagonal * 0.005,
              8,
              false,
            )
          : null,
      ),
    [marks, diagonal],
  )
  useEffect(() => {
    ghostMat.color.set(color)
    markMat.color.set(color)
    invalidate()
  }, [ghostMat, markMat, color, invalidate])
  useEffect(
    () => () => {
      ghostGeometry.dispose()
      ghostMat.dispose()
      markMat.dispose()
      arrow.dispose()
      for (const a of arcs) a?.dispose()
    },
    [ghostGeometry, ghostMat, markMat, arrow, arcs],
  )

  const ghosts = useRef<(Group | null)[]>([])
  const matrix = useMemo(() => new Matrix4(), [])
  useFrame((s) => {
    const amount = amountAt(s.clock.elapsedTime)
    motions.forEach((m, i) => {
      const g = ghosts.current[i]
      if (!g) return
      poseMatrix(motionPose(m, amount, part), matrix)
      g.matrix.copy(matrix)
    })
    if (!reducedMotion()) s.invalidate()
  })

  return (
    <group>
      {motions.map((m, i) => (
        <group
          key={`ghost-${i}`}
          ref={(g) => {
            ghosts.current[i] = g
          }}
          matrixAutoUpdate={false}
        >
          <mesh geometry={ghostGeometry} material={ghostMat} raycast={() => null} renderOrder={5} />
        </group>
      ))}
      {marks.map((m, i) => {
        const arc = arcs[i]
        const head = m.motion.kind === "slide" ? diagonal * 0.22 : diagonal * 0.07
        return (
          <group key={`mark-${i}`}>
            {arc ? (
              <mesh geometry={arc} material={markMat} raycast={() => null} renderOrder={6} />
            ) : null}
            <mesh
              geometry={arrow}
              material={markMat}
              matrix={glyphMatrix(m.tip, m.dir, head)}
              matrixAutoUpdate={false}
              raycast={() => null}
              renderOrder={6}
            />
          </group>
        )
      })}
    </group>
  )
}
