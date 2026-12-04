import { useThree } from "@react-three/fiber"
import { useEffect, useMemo } from "react"
import { Matrix4, MeshStandardMaterial } from "three"
import {
  createArrowGeometry,
  createFixtureGeometry,
  glyphMatrix,
  type Vec3,
} from "@loadpath/viewport/three"
import type { FaceId } from "@loadpath/contracts"
import type { DirectionJson } from "../../lib/load-command"
import type { LoadView, SupportView } from "../../lib/study-view"
import { glyphAnchors, type DrawnSurface } from "./scene-data"

const AXIS: Record<string, Vec3> = {
  "+X": [1, 0, 0],
  "-X": [-1, 0, 0],
  "+Y": [0, 1, 0],
  "-Y": [0, -1, 0],
  "+Z": [0, 0, 1],
  "-Z": [0, 0, -1],
}

function dirVector(d: DirectionJson): Vec3 {
  if (typeof d === "string") return AXIS[d] ?? [0, 0, -1]
  const len = Math.hypot(d[0], d[1], d[2]) || 1
  return [d[0] / len, d[1] / len, d[2] / len]
}

/** Arrow for one load at a surface point: pressure pushes into the face (suction pulls out). */
function loadDir(l: LoadView, normal: Vec3): Vec3 {
  const c = l.command
  if (c.kind !== "pressure") return dirVector(c.direction)
  const suction = c.value.trim().startsWith("-")
  return suction ? normal : [-normal[0], -normal[1], -normal[2]]
}

/** Triangle indices per face, so each face of a support or load gets its own glyphs. */
function trianglesOf(byFace: Map<FaceId, number[]>, faces: readonly FaceId[]) {
  return faces.map((f) => byFace.get(f) ?? [])
}

/** Arrow proportions: the arrow is `ARROW` of the part's diagonal; its head is this wide. */
const ARROW = 0.14
const HEAD_RADIUS = 0.3 * 0.045 * 2.4
const FIXTURE = 0.045
/** The fixture marker's disc radius, as a share of its size (createFixtureGeometry). */
const DISC_RADIUS = 0.34

/**
 * Green fixture markers and magenta load arrows, SolidWorks style, sized from the part. Drawn on
 * the undeformed part only: the viewport hides them over a deformed result, where they would float.
 * Anchors come from `glyphAnchors`: a ring at a hole's rim, spread points elsewhere, never closer
 * than a glyph's width.
 */
export function Glyphs({
  surface,
  byFace,
  supports,
  loads,
  diagonal,
  centroid,
  colors,
}: {
  surface: DrawnSurface
  byFace: Map<FaceId, number[]>
  supports: readonly SupportView[]
  loads: readonly LoadView[]
  diagonal: number
  centroid: Vec3
  colors: { fixture: string; load: string }
}) {
  const arrow = useMemo(() => createArrowGeometry(1, 0.3, HEAD_RADIUS / 2.4), [])
  const fixture = useMemo(() => createFixtureGeometry(1), [])
  const fixMat = useMemo(() => new MeshStandardMaterial({ roughness: 0.55, metalness: 0 }), [])
  const loadMat = useMemo(() => new MeshStandardMaterial({ roughness: 0.5, metalness: 0 }), [])
  const invalidate = useThree((s) => s.invalidate)
  useEffect(() => {
    fixMat.color.set(colors.fixture)
    loadMat.color.set(colors.load)
    invalidate()
  }, [fixMat, loadMat, colors.fixture, colors.load, invalidate])
  useEffect(
    () => () => {
      arrow.dispose()
      fixture.dispose()
      fixMat.dispose()
      loadMat.dispose()
    },
    [arrow, fixture, fixMat, loadMat],
  )

  const matrices = useMemo(() => {
    const fx: Matrix4[] = []
    const ld: Matrix4[] = []
    const fixSize = diagonal * FIXTURE
    const arrowLen = diagonal * ARROW
    const fixGap = { spacing: fixSize * DISC_RADIUS * 2.4, outset: fixSize * DISC_RADIUS * 1.2 }
    const arrowGap = { spacing: arrowLen * HEAD_RADIUS * 2.6, outset: arrowLen * HEAD_RADIUS * 1.3 }
    for (const s of supports) {
      if (s.suppressed) continue
      for (const p of glyphAnchors(surface, trianglesOf(byFace, s.faces as readonly FaceId[]), {
        count: 7,
        ...fixGap,
      })) {
        fx.push(glyphMatrix(p.at, [-p.normal[0], -p.normal[1], -p.normal[2]], fixSize))
      }
    }
    for (const l of loads) {
      if (l.suppressed) continue
      const c = l.command
      if (c.kind === "gravity") {
        ld.push(glyphMatrix(centroid, dirVector(c.direction), arrowLen * 1.3))
        continue
      }
      if (c.kind === "remote") {
        ld.push(glyphMatrix(c.point, dirVector(c.direction), arrowLen))
        continue
      }
      for (const p of glyphAnchors(surface, trianglesOf(byFace, l.faces as readonly FaceId[]), {
        count: 6,
        ...arrowGap,
      })) {
        ld.push(glyphMatrix(p.at, loadDir(l, p.normal), arrowLen))
      }
    }
    return { fx, ld }
  }, [surface, byFace, supports, loads, diagonal, centroid])

  return (
    <group>
      {matrices.fx.map((m, i) => (
        <mesh
          key={`f${i}`}
          geometry={fixture}
          material={fixMat}
          matrix={m}
          matrixAutoUpdate={false}
          raycast={() => null}
          renderOrder={3}
        />
      ))}
      {matrices.ld.map((m, i) => (
        <mesh
          key={`l${i}`}
          geometry={arrow}
          material={loadMat}
          matrix={m}
          matrixAutoUpdate={false}
          raycast={() => null}
          renderOrder={3}
        />
      ))}
    </group>
  )
}
