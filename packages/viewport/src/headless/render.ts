import { formatNumber } from "@loadpath/contracts"
import { autoDeformationScale, type ColormapName, colormapTable } from "../colormap"
import { plotTitle, RESULT_FIELD_PRESENTATION } from "../fields"
import { ABOVE_T, type PlotModel } from "../plot"
import {
  focusOn,
  placePart,
  type Projection,
  project,
  type V3,
  type ViewName,
  VIEW_NAMES,
  viewBasis,
  viewLabel,
} from "./camera"
import { fontSet, measureText } from "./font"
import { drawGlyphs, type Glyph, glyphReach, placeGlyphs } from "./glyphs"
import { mix, type Rgb8, RgbImage } from "./image"
import { prepareMesh } from "./mesh"
import {
  drawCallout,
  drawKey,
  drawLegend,
  drawNotes,
  drawTitleBlock,
  drawTriad,
  fillBackground,
  hatchColor,
  type OverlayContext,
} from "./overlay"
import { encodePng } from "./png"
import {
  createTarget,
  projectVertices,
  rasterEdges,
  rasterSilhouette,
  rasterSurface,
} from "./raster"
import { THEMES } from "./theme"

export interface RenderSurface {
  /** xyz per vertex, model units (mm). */
  readonly positions: Float32Array
  /** Three vertex indices per triangle. */
  readonly indices: Uint32Array
  /** CAD face id per triangle; enables face-boundary edges and `highlightFaces`. */
  readonly faceIds?: Uint32Array
}

export interface RenderOptions {
  readonly surface: RenderSurface
  /** A result plot from `plotModel`; null for a grey setup / geometry view. */
  readonly plot: PlotModel | null
  /** xyz per vertex, added to positions times `deformScale`. */
  readonly displacement?: Float32Array
  /**
   * Without a plot: defaults to the SolidWorks-style automatic scale when `displacement` is
   * given. With a plot, the plot's `deformation` sets it (one number for shape and legend note).
   */
  readonly deformScale?: number
  readonly view: ViewName
  readonly width: number
  readonly height: number
  readonly highlightFaces?: number[]
  /** Fixtures and loads, drawn on the visible parts of their target faces (needs faceIds). */
  readonly glyphs?: Glyph[]
  /** Study name. Contours add the plot name: "Bracket static · Stress1 (-vonMises-)". */
  readonly title?: string
  readonly colormap?: ColormapName
  readonly background?: "dark" | "light"
  /** A model point to close in on, centred: the weakest spot. Omitted, the whole part is fitted. */
  readonly focus?: V3
}

/** Thrown when the caller passes inconsistent buffers or sizes. Carries an agent-actionable fix. */
export class RenderInputError extends Error {
  readonly code = "InvalidRenderInput"
  constructor(
    message: string,
    readonly fix: string,
  ) {
    super(message)
    this.name = "RenderInputError"
  }
}

const MAX_SIDE = 8192
const SUPERSAMPLE = 2

const fail = (message: string, fix: string): never => {
  throw new RenderInputError(message, fix)
}

function validate(o: RenderOptions): void {
  const { positions, indices, faceIds } = o.surface
  if (!Number.isInteger(o.width) || !Number.isInteger(o.height) || o.width < 64 || o.height < 64)
    fail(
      `Image size ${o.width}×${o.height} is not valid.`,
      "Pass integer width and height of at least 64 pixels.",
    )
  if (o.width > MAX_SIDE || o.height > MAX_SIDE)
    fail(
      `Image size ${o.width}×${o.height} is too large.`,
      `Keep width and height at or below ${MAX_SIDE} pixels.`,
    )
  if (!VIEW_NAMES.includes(o.view))
    fail(`Unknown view "${String(o.view)}".`, `Use one of: ${VIEW_NAMES.join(", ")}.`)
  if (positions.length % 3 !== 0)
    fail("surface.positions length is not a multiple of 3.", "Pass xyz triples.")
  if (indices.length % 3 !== 0)
    fail("surface.indices length is not a multiple of 3.", "Pass three indices per triangle.")
  const nv = positions.length / 3
  for (let i = 0; i < indices.length; i++)
    if ((indices[i] ?? 0) >= nv)
      fail(
        `surface.indices[${i}] = ${indices[i]} is out of range (${nv} vertices).`,
        "Check the tessellation buffers belong together.",
      )
  if (faceIds && faceIds.length !== indices.length / 3)
    fail(
      `surface.faceIds has ${faceIds.length} entries for ${indices.length / 3} triangles.`,
      "Pass one face id per triangle.",
    )
  const plot = o.plot
  if (plot && plot.t.length !== nv)
    fail(
      `plot has ${plot.t.length} values for ${nv} vertices.`,
      "Build the plot from one scalar per surface vertex (nodal values mapped to the render surface).",
    )
  if (plot?.hatched && plot.hatched.length !== nv)
    fail(
      `plot has ${plot.hatched.length} trusted flags for ${nv} vertices.`,
      "Build the plot with one trusted flag (1 trusted, 0 inside an excluded singularity) per surface vertex.",
    )
  if (o.displacement && o.displacement.length !== positions.length)
    fail(
      `displacement has ${o.displacement.length} values for ${nv} vertices.`,
      "Pass an xyz displacement per surface vertex.",
    )
  if (o.plot && o.deformScale !== undefined)
    fail(
      "deformScale is given next to a plot.",
      "Pass the scale as the plot's deformation (plotModel input), so the legend note says it.",
    )
  if (o.deformScale !== undefined && !(o.deformScale >= 0 && Number.isFinite(o.deformScale)))
    fail(
      `deformScale ${o.deformScale} is not valid.`,
      "Pass a finite, non-negative scale, or omit it for the automatic scale.",
    )
  if (o.highlightFaces?.length && !faceIds)
    fail(
      "highlightFaces needs surface.faceIds.",
      "Pass faceIds with the surface, or omit highlightFaces.",
    )
  if (o.glyphs?.length && !faceIds)
    fail("glyphs need surface.faceIds.", "Pass faceIds with the surface, or omit glyphs.")
}

const hidden = (n: number) =>
  n === 0 ? "" : ` (${n} face${n === 1 ? "" : "s"} hidden in this view)`

function restDiagonal(p: Float32Array): number {
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < p.length; i++) {
    const c = i % 3
    const v = p[i] ?? 0
    if (v < (min[c] ?? 0)) min[c] = v
    if (v > (max[c] ?? 0)) max[c] = v
  }
  return (
    Math.hypot(
      (max[0] ?? 0) - (min[0] ?? 0),
      (max[1] ?? 0) - (min[1] ?? 0),
      (max[2] ?? 0) - (min[2] ?? 0),
    ) || 1
  )
}

/** Every text the image shows, so callers can check or quote it without reading pixels. */
export interface RenderAnnotations {
  /** Title block lines, top left. */
  readonly title: readonly string[]
  readonly legend: {
    readonly heading: string
    readonly range: readonly [number, number]
    /** Tick labels, top of the colour bar first. */
    readonly ticks: readonly string[]
  } | null
  /** Callouts with leader lines: "Max 50.98 MPa", "Min 1.44", "Singular 1". */
  readonly callouts: readonly { readonly text: string; readonly at: V3 }[]
  /**
   * Legend footer notes ("Yield 276 above scale", "Hatched: singular, peak 118.8", "Deformation
   * scale 47.6") and notes at the bottom left ("Max 48.64 MPa, hidden in this view").
   */
  readonly notes: readonly string[]
  /** Swatch key entries (setup views), e.g. "Fixture (1 face hidden in this view)". */
  readonly key: readonly string[]
}

export interface RenderedImage {
  readonly png: Uint8Array
  readonly annotations: RenderAnnotations
}

/**
 * Render a part, optionally with a result plot, to PNG bytes. Pure TypeScript: no GPU,
 * no native dependencies. Same colormap and legend math as the interactive viewport.
 */
export function renderPng(o: RenderOptions): Uint8Array {
  return renderImage(o).png
}

/** {@link renderPng}, plus the texts drawn on the image. */
export function renderImage(o: RenderOptions): RenderedImage {
  validate(o)
  const plot = o.plot
  const callouts: { text: string; at: V3 }[] = []
  const notes: string[] = []
  const key: string[] = []
  const theme = THEMES[o.background ?? "dark"]
  const d = o.width >= 1800 || o.height >= 1200 ? 2 : 1
  const fonts = fontSet(d)
  const { positions, indices, faceIds } = o.surface

  // Deformation.
  let deformScale = 0
  if (o.displacement) {
    let maxDisp = 0
    for (let i = 0; i < o.displacement.length; i += 3)
      maxDisp = Math.max(
        maxDisp,
        Math.hypot(o.displacement[i] ?? 0, o.displacement[i + 1] ?? 0, o.displacement[i + 2] ?? 0),
      )
    deformScale =
      plot !== null
        ? (plot.deformation?.scale ?? 0)
        : (o.deformScale ?? autoDeformationScale(maxDisp, restDiagonal(positions)))
  }
  const mesh = prepareMesh(positions, indices, faceIds, o.displacement, deformScale)

  const t = plot?.t
  const lut = colormapTable(o.colormap ?? "rainbow", 1024)

  // Layout (1× pixels).
  const title =
    plot === null
      ? o.title
      : o.title === undefined
        ? RESULT_FIELD_PRESENTATION[plot.field].plot
        : plotTitle(o.title, plot.field)
  // With a plot the deformation scale is one of its legend notes, as in the app; a setup view
  // has no legend, so it stays under the title.
  const captions =
    plot === null && o.displacement
      ? [
          deformScale === 1
            ? "Deformation scale 1, true scale"
            : `Deformation scale ${formatNumber(deformScale)}`,
        ]
      : []
  const titleLines =
    (title ? fonts.semibold.ascent + 6 * d : 0) + captions.length * (fonts.sans.ascent + 3 * d)
  const titleBottom = 18 * d + titleLines
  let legendRight = 0
  if (plot) {
    const tickW = Math.max(...plot.ticks.map((tk) => measureText(fonts.numbers, tk.label)))
    const footerW = Math.max(0, ...plot.notes.map((n) => measureText(fonts.sans, n.text)))
    legendRight = Math.max(
      30 * d + 18 * d + 8 * d + tickW + 24 * d,
      30 * d + 14 * d + footerW + 16 * d,
      Math.min(measureText(fonts.semibold, plot.heading) + 28 * d, 220 * d),
    )
  }
  const top = t ? Math.max(titleBottom, 24 * d) : Math.max(titleBottom + 8 * d, 24 * d)
  const area = { x: 16 * d, y: top, w: o.width - 32 * d, h: o.height - top - 28 * d }
  const glyphs = o.glyphs ?? []
  const basis = viewBasis(o.view)
  const reach = faceIds && glyphs.length > 0 ? glyphReach(glyphs, mesh, faceIds) : []
  const whole = placePart(basis, mesh.positions, reach, area, legendRight)
  // A close-up keeps clear of the legend: it may not fill the space beside it.
  const clear = Math.max(area.x, legendRight)
  const beside = { ...area, x: clear, w: area.x + area.w - clear }
  const fit = o.focus === undefined ? whole : focusOn(whole, mesh.positions, o.focus, beside)

  // 3D pass at 2× for antialiasing.
  const S = SUPERSAMPLE
  const big: Projection = {
    basis,
    scale: fit.scale * S,
    offsetX: fit.offsetX * S,
    offsetY: fit.offsetY * S,
  }
  const color = new RgbImage(o.width * S, o.height * S)
  fillBackground(color, theme)
  const target = createTarget(color)
  const screen = projectVertices(mesh, big)
  let highlighted: Uint8Array | undefined
  if (faceIds && o.highlightFaces?.length) {
    const set = new Set(o.highlightFaces)
    highlighted = new Uint8Array(mesh.triangleCount)
    for (let i = 0; i < mesh.triangleCount; i++) if (set.has(faceIds[i] ?? -1)) highlighted[i] = 1
  }
  const results = t !== undefined
  const hatchPeriod = 10 * S * d
  rasterSurface(
    target,
    mesh,
    screen,
    big,
    {
      t,
      lut,
      above: theme.above,
      base: theme.part,
      highlight: mix(theme.part, theme.selected, 0.82),
      highlighted,
      excluded: plot?.hatched ?? undefined,
      hatch: (x, y) => hatchColor(theme, x, y, hatchPeriod),
      ambient: results ? 0.58 : 0.5,
      diffuse: results ? 0.46 : 0.6,
      specular: results ? 0.05 : 0.12,
    },
    faceIds,
  )
  const px = S * d
  rasterEdges(target, mesh, screen, theme.edge, results ? 0.55 : 0.9, mesh.diagonal * 0.004, px)
  rasterSilhouette(target, theme.edge, results ? 0.7 : 0.95, 3 / big.scale)
  const placement = faceIds
    ? placeGlyphs(glyphs, mesh, faceIds, screen, target, big)
    : { placed: [], hiddenFaces: { fixture: 0, load: 0 } }
  drawGlyphs(
    target,
    placement.placed,
    big,
    mesh.diagonal,
    { fixture: theme.fixture, load: theme.load },
    px,
  )

  // 2D overlays at 1×.
  const img = color.downsample(S)
  const ctx: OverlayContext = { img, fonts, theme, d }
  drawTitleBlock(ctx, title, captions)
  const occupied: { x: number; y: number; w: number; h: number }[] = [
    { x: 0, y: 0, w: Math.max(legendRight, 240 * d), h: titleBottom + 8 * d },
    { x: o.width - 180 * d, y: o.height - 76 * d, w: 180 * d, h: 76 * d },
  ]
  if (plot) {
    for (const x of plot.notes.map((n) => n.text)) notes.push(x)
    const right = drawLegend(ctx, { plot, lut, top: titleBottom })
    occupied.push({ x: 0, y: 0, w: right, h: o.height })
    const center = project(
      fit,
      (mesh.bboxMin[0] + mesh.bboxMax[0]) / 2,
      (mesh.bboxMin[1] + mesh.bboxMax[1]) / 2,
      (mesh.bboxMin[2] + mesh.bboxMax[2]) / 2,
    )
    const covered = (x: number, y: number) => {
      const xi = Math.round(x) * S
      const yi = Math.round(y) * S
      if (xi < 0 || yi < 0 || xi >= color.width || yi >= color.height) return false
      return (target.depth[yi * color.width + xi] ?? -Infinity) !== -Infinity
    }
    /** True when the point is on the visible surface (not hidden behind the part). */
    const visible = (p: V3) => {
      const [x, y, z] = project(big, p[0], p[1], p[2])
      const xi = Math.round(x)
      const yi = Math.round(y)
      if (xi < 0 || yi < 0 || xi >= color.width || yi >= color.height) return false
      return (target.depth[yi * color.width + xi] ?? -Infinity) <= z + mesh.diagonal * 0.01
    }
    /** The colour the part shows at a vertex, for the callout's dot. */
    const colourAt = (i: number): Rgb8 => {
      const ti = plot.t[i] ?? 0
      if (ti > ABOVE_T) return theme.above
      const li = Math.round(Math.min(1, Math.max(0, ti)) * (lut.length / 4 - 1)) * 4
      return [lut[li] ?? 0, lut[li + 1] ?? 0, lut[li + 2] ?? 0]
    }
    const callout = (at: V3, text: string, marker: Rgb8) => {
      const p = project(fit, at[0], at[1], at[2])
      const dirX = p[0] >= center[0] ? 1 : -1
      const dirY = p[1] >= center[1] ? 1 : -1
      drawCallout(ctx, [p[0], p[1]], text, marker, occupied, [dirX, dirY], covered)
      callouts.push({ text, at })
    }
    const vertex = (i: number): V3 => [
      mesh.positions[i * 3] ?? 0,
      mesh.positions[i * 3 + 1] ?? 0,
      mesh.positions[i * 3 + 2] ?? 0,
    ]
    // An extreme behind the part gets a note instead of a leader to a misleading spot.
    const extremes = plot.callouts.map((c) => ({
      at: vertex(c.vertex),
      text: `${c.label} ${c.text}`,
      marker: colourAt(c.vertex),
    }))
    const hiddenNotes = extremes
      .filter((e) => !visible(e.at))
      .map((e) => `${e.text}, hidden in this view`)
    if (hiddenNotes.length > 0) {
      occupied.push(drawNotes(ctx, hiddenNotes))
      for (const x of hiddenNotes) notes.push(x)
    }
    for (const e of extremes) if (visible(e.at)) callout(e.at, e.text, e.marker)
    const excluded = plot.hatched
    if (excluded !== null) {
      // Label each singularity on the visible part of its hatched region, nearest the hot spot.
      const labelReach = mesh.diagonal * 0.15
      for (const [n, at] of plot.singularities.entries()) {
        let best = -1
        let bestD = labelReach
        for (let i = 0; i < excluded.length; i++) {
          if (excluded[i] !== 1) continue
          const dd = Math.hypot(
            (positions[i * 3] ?? 0) - at[0],
            (positions[i * 3 + 1] ?? 0) - at[1],
            (positions[i * 3 + 2] ?? 0) - at[2],
          )
          if (dd < bestD && visible(vertex(i))) {
            bestD = dd
            best = i
          }
        }
        if (best >= 0) callout(vertex(best), `Singular ${n + 1}`, theme.excludedA)
      }
    }
  } else {
    const entries: { label: string; color: Rgb8 }[] = []
    if (glyphs.some((g) => g.kind === "fixture"))
      entries.push({
        label: `Fixture${hidden(placement.hiddenFaces.fixture)}`,
        color: theme.fixture,
      })
    if (glyphs.some((g) => g.kind === "load"))
      entries.push({
        label: `External load${hidden(placement.hiddenFaces.load)}`,
        color: theme.load,
      })
    if (highlighted) entries.push({ label: "Selected faces", color: theme.selected })
    if (entries.length) drawKey(ctx, entries)
    for (const x of entries.map((e) => e.label)) key.push(x)
  }
  drawTriad(ctx, basis, viewLabel(o.view))

  const png = encodePng(
    new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength),
    img.width,
    img.height,
  )
  return {
    png,
    annotations: {
      title: [...(title === undefined ? [] : [title]), ...captions],
      legend:
        plot === null
          ? null
          : {
              heading: plot.heading,
              range: [plot.range.min, plot.range.max],
              ticks: plot.ticks.map((tk) => tk.label),
            },
      callouts,
      notes,
      key,
    },
  }
}
