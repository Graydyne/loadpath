// Loadpath's headless renderer (packages/viewport/src/headless/render.ts) with only its 3D pass:
// the same surface shading, colormap, singular hatch, edges, silhouette and fixture and load
// glyphs, drawn through a projection the caller fixes, so every state of the part lands on the
// same pixels. No title, legend, callouts or triad. Rendered twice, over black and over white, to
// recover a clean alpha channel (difference matting), so the part sits on the stage's own ground.
import { colormapTable } from "../../../../packages/viewport/src/colormap.ts"
import {
  type Projection,
  type V3,
  type ViewBasis,
} from "../../../../packages/viewport/src/headless/camera.ts"
import { drawGlyphs, placeGlyphs } from "../../../../packages/viewport/src/headless/glyphs.ts"
import { mix, RgbImage } from "../../../../packages/viewport/src/headless/image.ts"
import { type PreparedMesh, prepareMesh } from "../../../../packages/viewport/src/headless/mesh.ts"
import { hatchColor } from "../../../../packages/viewport/src/headless/overlay.ts"
import type { RenderOptions } from "../../../../packages/viewport/src/headless/render.ts"
import {
  createTarget,
  projectVertices,
  rasterEdges,
  rasterSilhouette,
  rasterSurface,
} from "../../../../packages/viewport/src/headless/raster.ts"
import { THEMES } from "../../../../packages/viewport/src/headless/theme.ts"

const S = 2 // render.ts SUPERSAMPLE

export interface Frame {
  readonly basis: ViewBasis
  /** Pixels per mm and the pixel of the model origin, at output size. */
  readonly scale: number
  readonly offsetX: number
  readonly offsetY: number
  readonly width: number
  readonly height: number
}

/**
 * prepareMesh welds vertices across CAD faces before averaging normals, so a flat face bends
 * towards the hole beside it and shades in streaks. The tessellation keeps a copy of each boundary
 * vertex per face: averaging over those copies (no weld) keeps flat faces flat.
 */
function smoothWithinFaces(mesh: PreparedMesh) {
  const n = mesh.vertexNormals
  n.fill(0)
  for (let t = 0; t < mesh.triangleCount; t++)
    for (let k = 0; k < 3; k++) {
      const v = mesh.indices[t * 3 + k] ?? 0
      for (let c = 0; c < 3; c++)
        n[v * 3 + c] = (n[v * 3 + c] ?? 0) + (mesh.faceNormals[t * 3 + c] ?? 0)
    }
  for (let v = 0; v < mesh.vertexCount; v++) {
    const l = Math.hypot(n[v * 3] ?? 0, n[v * 3 + 1] ?? 0, n[v * 3 + 2] ?? 0) || 1
    for (let c = 0; c < 3; c++) n[v * 3 + c] = (n[v * 3 + c] ?? 0) / l
  }
}

function pass(o: RenderOptions, f: Frame, theme: "dark" | "light", bg: number): RgbImage {
  const base = THEMES[theme]
  const th = { ...base, bgTop: [bg, bg, bg] as const, bgBottom: [bg, bg, bg] as const }
  const { positions, indices, faceIds } = o.surface
  const mesh = prepareMesh(positions, indices, faceIds, undefined, 0)
  smoothWithinFaces(mesh)
  const plot = o.plot
  const lut = colormapTable("rainbow", 1024)
  const big: Projection = {
    basis: f.basis,
    scale: f.scale * S,
    offsetX: f.offsetX * S,
    offsetY: f.offsetY * S,
  }
  const color = new RgbImage(f.width * S, f.height * S)
  color.data.fill(bg)
  const target = createTarget(color)
  const screen = projectVertices(mesh, big)
  let highlighted: Uint8Array | undefined
  if (faceIds && o.highlightFaces?.length) {
    const set = new Set(o.highlightFaces)
    highlighted = new Uint8Array(mesh.triangleCount)
    for (let i = 0; i < mesh.triangleCount; i++) if (set.has(faceIds[i] ?? -1)) highlighted[i] = 1
  }
  const results = plot !== null
  const d = 1
  rasterSurface(
    target,
    mesh,
    screen,
    big,
    {
      t: plot?.t,
      lut,
      above: th.above,
      base: th.part,
      highlight: mix(th.part, th.selected, 0.82),
      highlighted,
      excluded: plot?.hatched ?? undefined,
      hatch: (x, y) => hatchColor(th, x, y, 10 * S * d),
      ambient: results ? 0.58 : 0.5,
      diffuse: results ? 0.46 : 0.6,
      specular: results ? 0.05 : 0.12,
    },
    faceIds,
  )
  const px = S * d
  rasterEdges(target, mesh, screen, th.edge, results ? 0.55 : 0.9, mesh.diagonal * 0.004, px)
  rasterSilhouette(target, th.edge, results ? 0.7 : 0.95, 3 / big.scale)
  if (faceIds && o.glyphs?.length) {
    const placement = placeGlyphs(o.glyphs, mesh, faceIds, screen, target, big)
    drawGlyphs(
      target,
      placement.placed,
      big,
      mesh.diagonal,
      { fixture: th.fixture, load: th.load },
      px,
    )
  }
  return color.downsample(S)
}

/** RGBA pixels: the part over nothing. */
export function renderClean(o: RenderOptions, f: Frame, theme: "dark" | "light"): Uint8Array {
  const black = pass(o, f, theme, 0).data
  const white = pass(o, f, theme, 255).data
  const out = new Uint8Array(f.width * f.height * 4)
  for (let p = 0; p < f.width * f.height; p++) {
    let a = 0
    for (let c = 0; c < 3; c++) a += 255 - ((white[p * 3 + c] ?? 0) - (black[p * 3 + c] ?? 0))
    a = Math.max(0, Math.min(255, a / 3))
    out[p * 4 + 3] = Math.round(a)
    for (let c = 0; c < 3; c++)
      out[p * 4 + c] = a > 0 ? Math.min(255, Math.round(((black[p * 3 + c] ?? 0) * 255) / a)) : 0
  }
  return out
}

/** A projection that fits the given points into the frame with `margin` pixels on each side. */
export function fitFrame(
  basis: ViewBasis,
  points: Float32Array,
  width: number,
  height: number,
  margin: number,
): Frame {
  let minU = Infinity
  let maxU = -Infinity
  let minV = Infinity
  let maxV = -Infinity
  for (let i = 0; i < points.length; i += 3) {
    const p: V3 = [points[i] ?? 0, points[i + 1] ?? 0, points[i + 2] ?? 0]
    const u = p[0] * basis.right[0] + p[1] * basis.right[1] + p[2] * basis.right[2]
    const v = p[0] * basis.up[0] + p[1] * basis.up[1] + p[2] * basis.up[2]
    minU = Math.min(minU, u)
    maxU = Math.max(maxU, u)
    minV = Math.min(minV, v)
    maxV = Math.max(maxV, v)
  }
  const scale = Math.min(
    (width - 2 * margin) / (maxU - minU),
    (height - 2 * margin) / (maxV - minV),
  )
  return {
    basis,
    scale,
    offsetX: width / 2 - ((minU + maxU) / 2) * scale,
    offsetY: height / 2 + ((minV + maxV) / 2) * scale,
    width,
    height,
  }
}
