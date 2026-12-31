import { useThree } from "@react-three/fiber"
import { useEffect, useMemo } from "react"
import {
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Matrix4,
  MeshStandardMaterial,
  type MeshStandardMaterialParameters,
} from "three"
import {
  createArrowGeometry,
  createFixtureGeometry,
  glyphMatrix,
  type Vec3,
} from "@loadpath/viewport/three"
import { type FaceId, Vec3Schema, add, insidePatch, patchOutline, scale } from "@loadpath/contracts"
import { Schema } from "effect"
import { LOAD_STUDY } from "@loadpath/study"
import { directionVector } from "../../lib/direction"
import { type PatchDrawing, patchDrawing, patchJsonOf } from "../../lib/patch"
import type { LoadView, SupportView } from "../../lib/study-view"
import { glyphAnchors, type DrawnSurface } from "./scene-data"

/**
 * Which way a load's arrows point: the direction the session resolved for it (a reference such as
 * "normal to the top" on the current part), else the axis or vector its command names.
 */
function forceDir(l: LoadView): Vec3 {
  const c = l.command
  const named = "direction" in c ? directionVector(c.direction) : null
  return l.direction ?? named ?? [0, 0, -1]
}

/** Arrow for one load at a surface point: a load normal to its faces pushes in (negative pulls out). */
function loadDir(l: LoadView, normal: Vec3): Vec3 {
  const c = l.command
  if (LOAD_STUDY[c.kind].way !== "normal") return forceDir(l)
  const suction = c.value.trim().startsWith("-")
  return suction ? normal : [-normal[0], -normal[1], -normal[2]]
}

/** A point given as coordinates (a load off the part), not as a place on it. */
const isPoint = Schema.is(Vec3Schema)

/** Triangle indices per face, so each face of a support or load gets its own glyphs. */
function trianglesOf(byFace: Map<FaceId, number[]>, faces: readonly FaceId[]) {
  return faces.map((f) => byFace.get(f) ?? [])
}

/** The outward normal of a face's first drawn triangle; null for a face with none. */
function faceNormal(surface: DrawnSurface, triangles: readonly number[]): Vec3 | null {
  const t = triangles[0]
  if (t === undefined) return null
  const at = (k: number): Vec3 => {
    const v = surface.indices[t * 3 + k] ?? 0
    return [
      surface.positions[v * 3] ?? 0,
      surface.positions[v * 3 + 1] ?? 0,
      surface.positions[v * 3 + 2] ?? 0,
    ]
  }
  const [a, b, c] = [at(0), at(1), at(2)]
  const u: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
  const w: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
  return [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
}

/** Where an item's patch is drawn on its face; null for an item on whole faces. */
function itemPatch(
  item: SupportView | LoadView,
  surface: DrawnSurface,
  byFace: Map<FaceId, number[]>,
): PatchDrawing | null {
  const c = item.command
  const patch = "target" in c ? patchJsonOf(c.target) : null
  const host = item.faces[0] as FaceId | undefined
  const normal = host === undefined ? null : faceNormal(surface, byFace.get(host) ?? [])
  return patch === null || normal === null ? null : patchDrawing(patch, normal)
}

/**
 * The glyph anchors of an item: spread over its faces, or over its patch only (the patch's
 * centre when the patch is smaller than the spacing between glyphs).
 */
function anchorsOf(
  item: SupportView | LoadView,
  surface: DrawnSurface,
  byFace: Map<FaceId, number[]>,
  opts: { count: number; spacing: number; outset: number },
) {
  const all = glyphAnchors(surface, trianglesOf(byFace, item.faces as readonly FaceId[]), opts)
  const patch = itemPatch(item, surface, byFace)
  if (patch === null) return all
  const inside = all.filter((p) => insidePatch(p.at, patch.center, patch.shape, patch.frame))
  return inside.length > 0 ? inside : [{ at: patch.center, normal: patch.frame.normal }]
}

/** A patch as a thin see-through fill, just off its face, in the item's colour. */
function patchFill(patch: PatchDrawing, lift: number): BufferGeometry {
  const outline = patchOutline(patch.center, patch.shape, patch.frame, 48)
  const up = (p: Vec3): Vec3 => add(p, scale(patch.frame.normal, lift))
  const centre = up(patch.center)
  const corners = outline.flatMap((p, i) => {
    const q = outline[(i + 1) % outline.length] ?? p
    return [...centre, ...up(p), ...up(q)]
  })
  const g = new BufferGeometry()
  g.setAttribute("position", new Float32BufferAttribute(corners, 3))
  return g
}

/** Arrow proportions: the arrow is `ARROW` of the part's diagonal; its head is this wide. */
const ARROW = 0.14
const HEAD_RADIUS = 0.3 * 0.045 * 2.4
const FIXTURE = 0.045
/** The fixture marker's disc radius, as a share of its size (createFixtureGeometry). */
const DISC_RADIUS = 0.34

/**
 * How an item's glyphs are drawn. "set": the study's own, solid. "proposed": an agent's, not yet
 * accepted, see-through and over the part. While the person points at one change in the list, that
 * one is "pointed": solid and seen through the part; the other proposed ones stand "aside".
 */
export type GlyphLook = "set" | "proposed" | "aside" | "pointed"

export const GLYPH_LOOK = {
  set: { opacity: 1, material: {}, order: 3 },
  proposed: {
    opacity: 0.7,
    material: { transparent: true, opacity: 0.7, depthWrite: false },
    order: 4,
  },
  aside: {
    opacity: 0.25,
    material: { transparent: true, opacity: 0.25, depthWrite: false },
    order: 4,
  },
  pointed: { opacity: 1, material: { transparent: true, depthTest: false }, order: 21 },
} as const satisfies Readonly<
  Record<
    GlyphLook,
    {
      readonly opacity: number
      readonly material: MeshStandardMaterialParameters
      readonly order: number
    }
  >
>

const glyphMaterial = (roughness: number, look: GlyphLook) =>
  new MeshStandardMaterial({ roughness, metalness: 0, ...GLYPH_LOOK[look].material })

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
  look = "set",
}: {
  surface: DrawnSurface
  byFace: Map<FaceId, number[]>
  supports: readonly SupportView[]
  loads: readonly LoadView[]
  diagonal: number
  centroid: Vec3
  colors: { fixture: string; load: string }
  look?: GlyphLook
}) {
  const arrow = useMemo(() => createArrowGeometry(1, 0.3, HEAD_RADIUS / 2.4), [])
  const fixture = useMemo(() => createFixtureGeometry(1), [])
  const fixMat = useMemo(() => glyphMaterial(0.55, look), [look])
  const loadMat = useMemo(() => glyphMaterial(0.5, look), [look])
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
    /** Where a load with no direction (a service temperature) puts its thermometer. */
    const thermometers: Vec3[] = []
    const fixSize = diagonal * FIXTURE
    const arrowLen = diagonal * ARROW
    const fixGap = { spacing: fixSize * DISC_RADIUS * 2.4, outset: fixSize * DISC_RADIUS * 1.2 }
    const arrowGap = { spacing: arrowLen * HEAD_RADIUS * 2.6, outset: arrowLen * HEAD_RADIUS * 1.3 }
    for (const s of supports) {
      if (s.suppressed) continue
      for (const p of anchorsOf(s, surface, byFace, { count: 7, ...fixGap })) {
        fx.push(glyphMatrix(p.at, [-p.normal[0], -p.normal[1], -p.normal[2]], fixSize))
      }
    }
    for (const l of loads) {
      if (l.suppressed) continue
      const c = l.command
      const acts = LOAD_STUDY[c.kind].acts
      if (acts === "body" && LOAD_STUDY[c.kind].way === "none") {
        thermometers.push(centroid)
        continue
      }
      if (acts === "body") {
        ld.push(glyphMatrix(centroid, forceDir(l), arrowLen * 1.3))
        continue
      }
      if (acts === "point" && "point" in c && isPoint(c.point)) {
        ld.push(glyphMatrix(c.point, forceDir(l), arrowLen))
        continue
      }
      for (const p of anchorsOf(l, surface, byFace, { count: 6, ...arrowGap })) {
        ld.push(glyphMatrix(p.at, loadDir(l, p.normal), arrowLen))
      }
    }
    return { fx, ld, thermometers, size: arrowLen }
  }, [surface, byFace, supports, loads, diagonal, centroid])

  // Patches: the part of a face each item acts on, filled in its colour just off the face.
  const patches = useMemo(() => {
    const lift = diagonal * 1e-3
    const of = (items: readonly (SupportView | LoadView)[], tone: "fixture" | "load") =>
      items.flatMap((item) => {
        const patch = item.suppressed ? null : itemPatch(item, surface, byFace)
        return patch === null ? [] : [{ geometry: patchFill(patch, lift), tone }]
      })
    return [...of(supports, "fixture"), ...of(loads, "load")]
  }, [surface, byFace, supports, loads, diagonal])
  useEffect(() => () => patches.forEach((p) => p.geometry.dispose()), [patches])

  return (
    <group>
      {patches.map((p, i) => (
        <mesh
          key={`p${i}`}
          geometry={p.geometry}
          raycast={() => null}
          renderOrder={GLYPH_LOOK[look].order}
        >
          <meshBasicMaterial
            color={p.tone === "fixture" ? colors.fixture : colors.load}
            transparent
            opacity={GLYPH_LOOK[look].opacity * 0.45}
            depthWrite={false}
            side={DoubleSide}
          />
        </mesh>
      ))}
      {matrices.fx.map((m, i) => (
        <mesh
          key={`f${i}`}
          geometry={fixture}
          material={fixMat}
          matrix={m}
          matrixAutoUpdate={false}
          raycast={() => null}
          renderOrder={GLYPH_LOOK[look].order}
        />
      ))}
      {/* A service temperature: a small thermometer at the part's centre, bulb down. */}
      {matrices.thermometers.map((at, i) => (
        <group key={`t${i}`} position={at} renderOrder={GLYPH_LOOK[look].order}>
          <mesh material={loadMat} raycast={() => null} position={[0, 0, matrices.size * 0.12]}>
            <sphereGeometry args={[matrices.size * 0.09, 16, 12]} />
          </mesh>
          <mesh
            material={loadMat}
            raycast={() => null}
            rotation={[Math.PI / 2, 0, 0]}
            position={[0, 0, matrices.size * 0.42]}
          >
            <cylinderGeometry
              args={[matrices.size * 0.035, matrices.size * 0.035, matrices.size * 0.5, 12]}
            />
          </mesh>
        </group>
      ))}
      {matrices.ld.map((m, i) => (
        <mesh
          key={`l${i}`}
          geometry={arrow}
          material={loadMat}
          matrix={m}
          matrixAutoUpdate={false}
          raycast={() => null}
          renderOrder={GLYPH_LOOK[look].order}
        />
      ))}
    </group>
  )
}
