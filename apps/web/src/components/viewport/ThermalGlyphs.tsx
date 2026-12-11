import { useThree } from "@react-three/fiber"
import { useEffect, useMemo } from "react"
import {
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Matrix4,
  MeshStandardMaterial,
} from "three"
import { createArrowGeometry, glyphMatrix, type Vec3 } from "@loadpath/viewport/three"
import type { FaceId } from "@loadpath/contracts"
import { THERMAL_UI } from "../../lib/kinds/thermals"
import type { ThermalView } from "../../lib/study-view"
import { glyphAnchors, type DrawnSurface } from "./scene-data"

/** Arrow length as a share of the part's diagonal: shorter than a load's, so the two read apart. */
const ARROW = 0.11
const HEAD = 0.3 * 0.045 * 1.6
const GHOST_OPACITY = 0.38

/** Which way heat crosses the faces: into the part, out of it, or neither (a held temperature). */
function heatWay(t: ThermalView): "in" | "out" | null {
  const arrows = THERMAL_UI[t.command.kind].arrows
  if (arrows === "none") return null
  if (arrows === "out") return "out"
  const value = "value" in t.command ? String(t.command.value).trim() : ""
  return value.startsWith("-") ? "out" : "in"
}

/** The highest point of the part along Z. */
function topOf(surface: DrawnSurface): number {
  let top = -Infinity
  for (let i = 2; i < surface.positions.length; i += 3)
    top = Math.max(top, surface.positions[i] ?? 0)
  return Number.isFinite(top) ? top : 0
}

/** The item's faces as one see-through overlay just off the part. */
function faceTint(surface: DrawnSurface, triangles: readonly number[], lift: number) {
  const out: number[] = []
  for (const t of triangles) {
    const corner = (k: number): Vec3 => {
      const v = surface.indices[t * 3 + k] ?? 0
      return [
        surface.positions[v * 3] ?? 0,
        surface.positions[v * 3 + 1] ?? 0,
        surface.positions[v * 3 + 2] ?? 0,
      ]
    }
    const [a, b, c] = [corner(0), corner(1), corner(2)]
    const u: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
    const w: Vec3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]]
    const n: Vec3 = [
      u[1] * w[2] - u[2] * w[1],
      u[2] * w[0] - u[0] * w[2],
      u[0] * w[1] - u[1] * w[0],
    ]
    const len = Math.hypot(...n) || 1
    for (const p of [a, b, c])
      for (const [i, x] of p.entries()) out.push(x + ((n[i] ?? 0) / len) * lift)
  }
  const g = new BufferGeometry()
  g.setAttribute("position", new Float32BufferAttribute(out, 3))
  return g
}

/**
 * Heat boundaries on the part, in the thermal colour: their faces tinted, with short arrows for
 * heat crossing them (into the part for heat put in, out of it for convection and radiation). A
 * heat power made in the whole part is one arrow into its centre. Drawn on the undeformed part.
 */
export function ThermalGlyphs({
  surface,
  byFace,
  thermals,
  diagonal,
  centroid,
  color,
  ghost = false,
}: {
  surface: DrawnSurface
  byFace: Map<FaceId, number[]>
  thermals: readonly ThermalView[]
  diagonal: number
  centroid: Vec3
  color: string
  ghost?: boolean
}) {
  const arrow = useMemo(() => createArrowGeometry(1, 0.3, HEAD), [])
  const material = useMemo(
    () =>
      new MeshStandardMaterial({
        roughness: 0.5,
        metalness: 0,
        ...(ghost ? { transparent: true, opacity: GHOST_OPACITY, depthWrite: false } : {}),
      }),
    [ghost],
  )
  const invalidate = useThree((s) => s.invalidate)
  useEffect(() => {
    material.color.set(color)
    invalidate()
  }, [material, color, invalidate])
  useEffect(
    () => () => {
      arrow.dispose()
      material.dispose()
    },
    [arrow, material],
  )

  const drawn = useMemo(() => {
    const len = diagonal * ARROW
    const gap = { spacing: len * HEAD * 9, outset: len * HEAD * 4 }
    const arrows: Matrix4[] = []
    const tints: BufferGeometry[] = []
    for (const t of thermals) {
      if (t.suppressed) continue
      const faces = t.faces as readonly FaceId[]
      const way = heatWay(t)
      if (faces.length === 0) {
        // Heat made in the whole part: one arrow onto the top of the part above its centre, down
        // for heat made, up and away for heat drawn out.
        const top: Vec3 = [centroid[0], centroid[1], topOf(surface)]
        const up: Vec3 = [top[0], top[1], top[2] + len * 1.3]
        if (way === "in") arrows.push(glyphMatrix(top, [0, 0, -1], len * 1.3))
        if (way === "out") arrows.push(glyphMatrix(up, [0, 0, 1], len * 1.3))
        continue
      }
      const triangles = faces.map((f) => byFace.get(f) ?? [])
      tints.push(faceTint(surface, triangles.flat(), diagonal * 1e-3))
      if (way === null) continue
      for (const p of glyphAnchors(surface, triangles, { count: 5, ...gap })) {
        const n = p.normal
        // An arrow into the part ends at the face; one out of it starts there.
        const dir: Vec3 = way === "in" ? [-n[0], -n[1], -n[2]] : n
        const at: Vec3 =
          way === "in" ? p.at : [p.at[0] + n[0] * len, p.at[1] + n[1] * len, p.at[2] + n[2] * len]
        arrows.push(glyphMatrix(at, dir, len))
      }
    }
    return { arrows, tints }
  }, [surface, byFace, thermals, diagonal, centroid])
  useEffect(() => () => drawn.tints.forEach((g) => g.dispose()), [drawn])

  return (
    <group>
      {drawn.tints.map((g, i) => (
        <mesh key={`t${i}`} geometry={g} raycast={() => null} renderOrder={ghost ? 4 : 3}>
          <meshBasicMaterial
            color={color}
            transparent
            opacity={ghost ? GHOST_OPACITY * 0.5 : 0.32}
            depthWrite={false}
            side={DoubleSide}
          />
        </mesh>
      ))}
      {drawn.arrows.map((m, i) => (
        <mesh
          key={`a${i}`}
          geometry={arrow}
          material={material}
          matrix={m}
          matrixAutoUpdate={false}
          raycast={() => null}
          renderOrder={ghost ? 4 : 3}
        />
      ))}
    </group>
  )
}
