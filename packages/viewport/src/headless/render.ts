import type { UpAxis } from "@loadpath/contracts"
import type { FreeMotion } from "@loadpath/contracts"
import { autoDeformationScale, colormapTable, type UserColormap } from "../colormap"
import { ISOLATE_DIM, plotName, plotTitle } from "../fields"
import { freeMotionSentence } from "../free-motion"
import { ABOVE_T, deformationNote, plotColormap, type PlotModel } from "../plot"
import {
  blendField,
  blendFlags,
  type ClipPlane,
  clipSurface,
  removedBy,
  type SectionCap,
  sectionCaption,
} from "../section"
import {
  focusOn,
  placePart,
  type Projection,
  project,
  type V3,
  type ViewName,
  VIEW_NAMES,
  viewBasis,
  viewBasisUp,
  viewLabel,
} from "./camera"
import { floorBelow, groundGrid } from "../grid"
import { upComponent } from "../up"
import { fontSet, measureText } from "./font"
import { drawGrid, gridViewOfProjection } from "./grid"
import { drawGlyphs, type Glyph, glyphReach, placeGlyphs } from "./glyphs"
import { mix, type Rgb8, RgbImage } from "./image"
import { prepareMesh } from "./mesh"
import { drawMotions, motionReach } from "./motion"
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

/** A section view: the plane, and the cut face with the drawn field on it (`section.ts`). */
export interface RenderSection {
  readonly plane: ClipPlane
  readonly cap: SectionCap
  /** The plotted field per cap vertex; null without a plot. */
  readonly values: Float32Array | null
  /** 1 per cap vertex whose stress is trusted; null for a field that is always real. */
  readonly trusted: Uint8Array | null
  /** xyz per cap vertex; required when `displacement` is given. */
  readonly displacement: Float32Array | null
}

export interface RenderOptions {
  readonly surface: RenderSurface
  /** Cut the part by a plane and fill the cut face; callouts on the removed side become notes. */
  readonly section?: RenderSection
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
  /**
   * A setup view of an under-held part: how it would move, as a ghost slid or swung along each
   * free motion with an arrow or arc (the study's UnderConstrained problem's `motions`).
   */
  readonly motions?: readonly FreeMotion[]
  /** Study name. Contours add the plot name: "Bracket static · Stress1 (von Mises)". */
  readonly title?: string
  /** The person's colour map; a plot with its own (principal stress, below target) keeps it. */
  readonly colormap?: UserColormap
  readonly background?: "dark" | "light"
  /** A model point to close in on, centred: the weakest spot. Omitted, the whole part is fitted. */
  readonly focus?: V3
  /**
   * The displacement the camera and ground are fitted to, instead of `displacement`: an
   * animation's frames pass their largest one, so every frame shares one camera.
   */
  readonly fitDisplacement?: Float32Array
  /**
   * Points the camera also fits (the corners of another run's part), so two pictures drawn with
   * the same ones share one camera.
   */
  readonly fitAlso?: readonly V3[]
  /** Which model axis stands up in the picture (the study's `up`); Z when omitted. */
  readonly up?: UpAxis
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
  const section = o.section
  if (section) {
    const nc = section.cap.positions.length / 3
    if (section.cap.blend.w.length !== nc)
      fail("section.cap.blend does not match its vertices.", "Build the cap with sectionCap.")
    if (plot && section.values?.length !== nc)
      fail(
        `section has ${section.values?.length ?? 0} values for ${nc} cap vertices.`,
        "Blend the plotted field onto the cap with blendField.",
      )
    if (section.trusted && section.trusted.length !== nc)
      fail(
        `section has ${section.trusted.length} trusted flags for ${nc} cap vertices.`,
        "Blend the trusted mask onto the cap with blendFlags.",
      )
    if (o.displacement && section.displacement?.length !== nc * 3)
      fail(
        "section.displacement does not give an xyz per cap vertex.",
        "Blend the displacement onto the cap with blendField(…, 3).",
      )
  }
}

/** Face id of the cut face's triangles: never a CAD face's, so its outline is drawn. */
const CAP_FACE = 0xffffffff

/** What the rasteriser draws: the surface, cut and capped when there is a section. */
interface Drawn {
  readonly positions: Float32Array
  readonly indices: Uint32Array
  readonly faceIds: Uint32Array | undefined
  readonly t: Float32Array | undefined
  readonly excluded: Uint8Array | undefined
  readonly displacement: Float32Array | undefined
}

const concat = (a: Float32Array, b: Float32Array, c: Float32Array): Float32Array => {
  const out = new Float32Array(a.length + b.length + c.length)
  out.set(a)
  out.set(b, a.length)
  out.set(c, a.length + b.length)
  return out
}

/** The hatched (untrusted) vertices a plot excludes, if it has any. */
const excludedOf = (h: Uint8Array | null | undefined) => (h ? h : undefined)

/**
 * The surface as drawn. With a section, the source vertices keep their indices (callouts point
 * at them), the cut edges' vertices follow, then the cap's.
 */
function drawn(o: RenderOptions): Drawn {
  const plot = o.plot
  const s = o.section
  if (!s)
    return {
      positions: o.surface.positions,
      indices: o.surface.indices,
      faceIds: o.surface.faceIds,
      t: plot?.t,
      excluded: excludedOf(plot?.hatched),
      displacement: o.displacement,
    }
  const clipped = clipSurface(o.surface, s.plane)
  const base = clipped.positions.length / 3
  const cap = s.cap
  const indices = new Uint32Array(clipped.indices.length + cap.indices.length)
  indices.set(clipped.indices)
  for (let i = 0; i < cap.indices.length; i++)
    indices[clipped.indices.length + i] = (cap.indices[i] ?? 0) + base
  const capTris = cap.indices.length / 3
  const faceIds = new Uint32Array(indices.length / 3)
  faceIds.set(clipped.faceIds ?? new Uint32Array(clipped.indices.length / 3))
  faceIds.fill(CAP_FACE, faceIds.length - capTris)
  const nc = cap.positions.length / 3
  const t =
    plot && s.values
      ? concat(plot.t, blendField(clipped.added, plot.t), s.values.map(plot.tOf))
      : undefined
  // Excluded (hatched) where the stress is not real: a cut-edge vertex if either end is.
  const skinTrusted = plot?.hatched ? plot.hatched.map((h) => (h === 1 ? 0 : 1)) : null
  const capTrusted = plot ? s.trusted : null
  const excluded =
    skinTrusted === null && capTrusted === null
      ? undefined
      : Uint8Array.from(
          [
            ...(skinTrusted ?? new Uint8Array(clipped.sourceCount).fill(1)),
            ...(skinTrusted
              ? blendFlags(clipped.added, skinTrusted)
              : new Uint8Array(clipped.added.w.length).fill(1)),
            ...(capTrusted ?? new Uint8Array(nc).fill(1)),
          ],
          (f) => (f === 1 ? 0 : 1),
        )
  const displacement =
    o.displacement && s.displacement
      ? concat(o.displacement, blendField(clipped.added, o.displacement, 3), s.displacement)
      : undefined
  return {
    positions: concat(clipped.positions, new Float32Array(0), cap.positions),
    indices,
    faceIds,
    t,
    excluded,
    displacement,
  }
}

/** The displacement the camera fits: `fitDisplacement` on an uncut part, else what is drawn. */
const fitCut = (o: RenderOptions, cut: Drawn): Float32Array | undefined =>
  o.section === undefined ? o.fitDisplacement : cut.displacement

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
  /** Callouts: "Max 50.98 MPa", "Min 1.44", "The edge of the fixed support, left out: 118 → 152 MPa when refined". */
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
  /** The picture's RGB bytes (width × height × 3), for composing panes. */
  readonly rgb: Uint8Array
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
  const { positions } = o.surface
  const cut = drawn(o)
  const { indices, faceIds } = cut
  const section = o.section ?? null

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
  const mesh = prepareMesh(cut.positions, indices, faceIds, cut.displacement, deformScale)

  const t = cut.t
  const chosen = o.colormap ?? "rainbow"
  const lut = colormapTable(plot === null ? chosen : plotColormap(plot, chosen), 1024)

  // Layout (1× pixels).
  const title =
    plot === null
      ? o.title
      : o.title === undefined
        ? plotName(plot.field)
        : plotTitle(o.title, plot.field)
  // With a plot the deformation scale is one of its legend notes, as in the app; a setup view
  // has no legend, so it stays under the title.
  const captions = [
    ...(section === null ? [] : [sectionCaption(section.plane)]),
    ...(plot === null && o.displacement
      ? [deformationNote({ scale: deformScale, auto: o.deformScale === undefined })]
      : []),
  ]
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
  const up = o.up ?? "+Z"
  const basis = viewBasisUp(o.view, up)
  const motions = plot === null ? (o.motions ?? []) : []
  const reach = [
    ...(o.fitAlso ?? []),
    ...(faceIds && glyphs.length > 0 ? glyphReach(glyphs, mesh, faceIds) : []),
    ...motionReach(motions, mesh),
  ]
  // An animation fits every frame to its largest one, so the camera holds still.
  const fitted =
    o.fitDisplacement === undefined
      ? mesh.positions
      : prepareMesh(cut.positions, indices, faceIds, fitCut(o, cut), deformScale).positions
  const whole = placePart(basis, fitted, reach, area, legendRight)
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
  // The ground grid under the shape as drawn, as the app draws it for this view.
  const floor = floorBelow(
    positions,
    o.fitDisplacement ?? o.displacement ?? null,
    deformScale,
    restDiagonal(positions),
    upComponent(up),
  )
  // The grid lies in the Z-up frame: the same picture, seen through the frame's own basis.
  const frame: Projection = { ...big, basis: viewBasis(o.view) }
  drawGrid(
    color,
    frame,
    groundGrid(gridViewOfProjection(frame, color.width, color.height, floor)),
    { minor: theme.grid, major: theme.gridMajor },
    S * d,
  )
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
      excluded: cut.excluded,
      hatch: (x, y) => hatchColor(theme, x, y, hatchPeriod),
      ...(plot?.isolate === true ? { dim: { toward: theme.part, amount: ISOLATE_DIM } } : {}),
      ambient: results ? 0.58 : 0.5,
      diffuse: results ? 0.46 : 0.6,
      specular: results ? 0.05 : 0.12,
    },
    faceIds,
  )
  const px = S * d
  rasterEdges(target, mesh, screen, theme.edge, results ? 0.55 : 0.9, mesh.diagonal * 0.004, px)
  rasterSilhouette(target, theme.edge, results ? 0.7 : 0.95, 3 / big.scale)
  // The undeformed shape's feature edges over the deformed one, never hidden by it: which way
  // the part moved reads at a glance, and the contour stays readable (no second shaded body).
  if (plot?.undeformed === true && deformScale > 0) {
    const rest = prepareMesh(cut.positions, indices, faceIds, undefined, 0)
    rasterEdges(target, rest, projectVertices(rest, big), theme.ghost, 0.6, Infinity, px)
  }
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
  drawMotions(target, motions, mesh, big, theme.fail, px)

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
    const restVertex = (i: number): V3 => [
      positions[i * 3] ?? 0,
      positions[i * 3 + 1] ?? 0,
      positions[i * 3 + 2] ?? 0,
    ]
    const vertex = (i: number): V3 => [
      mesh.positions[i * 3] ?? 0,
      mesh.positions[i * 3 + 1] ?? 0,
      mesh.positions[i * 3 + 2] ?? 0,
    ]
    // An extreme behind the part gets a note instead of a leader to a misleading spot, and so
    // does one the section cut away.
    const cutAway = (c: { readonly at: V3 }) => section !== null && removedBy(section.plane, c.at)
    const extremes = plot.callouts.map((c) => ({
      at: vertex(c.vertex),
      text: `${c.label} ${c.text}`,
      marker: colourAt(c.vertex),
      cut: cutAway(c),
    }))
    const hiddenNotes = extremes
      .filter((e) => e.cut || !visible(e.at))
      .map((e) => `${e.text}, ${e.cut ? "cut away by the section" : "hidden in this view"}`)
    if (hiddenNotes.length > 0) {
      occupied.push(drawNotes(ctx, hiddenNotes))
      for (const x of hiddenNotes) notes.push(x)
    }
    for (const e of extremes) if (!e.cut && visible(e.at)) callout(e.at, e.text, e.marker)
    const excluded = plot.hatched
    if (excluded !== null) {
      // Label each singularity on the visible part of its hatched region, nearest the hot spot.
      const labelReach = mesh.diagonal * 0.15
      for (const { at, label } of plot.singularities) {
        let best = -1
        let bestD = labelReach
        for (let i = 0; i < excluded.length; i++) {
          if (excluded[i] !== 1) continue
          if (section !== null && removedBy(section.plane, restVertex(i))) continue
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
        if (best >= 0) callout(vertex(best), label, theme.excludedA)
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
    if (motions.length > 0) {
      const sentence = freeMotionSentence(motions)
      entries.push({ label: sentence.replace(/\.$/, ""), color: theme.fail })
      notes.push(sentence)
    }
    if (entries.length) drawKey(ctx, entries)
    for (const x of entries.map((e) => e.label)) key.push(x)
  }
  drawTriad(ctx, basis, viewLabel(o.view))

  const rgb = new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength)
  const png = encodePng(rgb, img.width, img.height)
  return {
    png,
    rgb,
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
