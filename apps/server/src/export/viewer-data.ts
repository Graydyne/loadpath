import { gzipSync } from "node:zlib"
import { EXPORT_PLOTS, type ResultSummary, formatNumber } from "@loadpath/contracts"
import { QUALITY_WORD } from "@loadpath/report"
import { studyTitle } from "@loadpath/study"
import {
  ABOVE_T,
  VIEWPORT_TOKENS,
  colormapTable,
  deformationNote,
  frameToModel,
  plotBarCss,
  plotColormap,
} from "@loadpath/viewport"
import { type RenderOptions, viewBasisUp } from "@loadpath/viewport/headless"

/*
 * What the HTML viewer draws, worked out here with the same plot models results.render uses (the
 * legend's ticks, notes and Max/Min callouts are their words, the colours their colour maps), so
 * the file shows what the app and a PNG show. Arrays are quantised and gzipped, then base64:
 * positions to 1/65535 of the part's box, colour coordinates to 1/65535 of the scale.
 */

/** The colour coordinate t runs a little past [0, 1] (values above the scale); it is stored on this span. */
export const T_SPAN = [-0.05, 1.05] as const

/** One plot of the viewer: its colours per vertex and its legend, all in the plot model's words. */
export interface ViewerPlot {
  readonly field: (typeof EXPORT_PLOTS)[number]
  readonly heading: string
  /** gzip+base64 Uint16 per vertex: t on T_SPAN. */
  readonly t: string
  /** gzip+base64 Uint8 per vertex, 1 where hatched (not trusted); absent when every value is real. */
  readonly hatched?: string
  /** RGBA8 colour map, 256 texels, base64. */
  readonly lut: string
  /** CSS stops of the legend bar, bottom to top. */
  readonly bar: string
  readonly ticks: readonly { readonly t: number; readonly label: string }[]
  readonly notes: readonly string[]
  readonly callouts: readonly { readonly vertex: number; readonly text: string }[]
}

export interface ViewerData {
  readonly title: string
  readonly finishedAt: string
  readonly generatedAt: string
  readonly verdict: { readonly headline: string; readonly detail: string }
  readonly quality: { readonly word: string; readonly checks: readonly string[] }
  readonly vertices: number
  readonly triangles: number
  /** The part's box, mm: positions are quantised in it. */
  readonly box: { readonly min: readonly number[]; readonly max: readonly number[] }
  /** gzip+base64 Uint16 xyz per vertex. */
  readonly positions: string
  /** gzip+base64 Uint32 three per triangle. */
  readonly indices: string
  /** gzip+base64 Int16 xyz per vertex, times maxDisplacement / 32767 mm. */
  readonly displacement: string
  readonly maxDisplacement: number
  /** The automatic deformation scale, and its legend line. */
  readonly deformScale: number
  readonly deformNote: string
  readonly tSpan: readonly [number, number]
  readonly aboveT: number
  readonly colours: { readonly background: string; readonly above: string; readonly edge: string }
  /** The view results.render draws (right, up, toward the eye), and the part's up axis, in model axes. */
  readonly camera: {
    readonly right: readonly number[]
    readonly up: readonly number[]
    readonly toward: readonly number[]
    readonly worldUp: readonly number[]
  }
  readonly plots: readonly ViewerPlot[]
}

const pack = (a: ArrayBufferView): string =>
  gzipSync(new Uint8Array(a.buffer, a.byteOffset, a.byteLength), { level: 9 }).toString("base64")

const quantise = (v: number, lo: number, hi: number): number =>
  Math.round(Math.min(1, Math.max(0, (v - lo) / (hi - lo || 1))) * 65535)

function boxOf(p: Float32Array) {
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < p.length; i++) {
    const c = i % 3
    min[c] = Math.min(min[c] ?? 0, p[i] ?? 0)
    max[c] = Math.max(max[c] ?? 0, p[i] ?? 0)
  }
  return { min, max }
}

const plotOf = (options: RenderOptions): ViewerPlot | null => {
  const plot = options.plot
  if (plot === null) return null
  const field = EXPORT_PLOTS.find((f) => f === plot.field)
  if (field === undefined) return null
  const t = Uint16Array.from(plot.t, (v) => quantise(v, T_SPAN[0], T_SPAN[1]))
  const lut = colormapTable(plotColormap(plot, "rainbow"), 256)
  const deform = plot.deformation === null ? null : deformationNote(plot.deformation)
  return {
    field,
    heading: plot.heading,
    t: pack(t),
    ...(plot.hatched === null || !plot.hatched.includes(1) ? {} : { hatched: pack(plot.hatched) }),
    lut: Buffer.from(lut).toString("base64"),
    bar: plotBarCss(plot, "rainbow", null),
    ticks: plot.ticks.map((tk) => ({ t: tk.t, label: tk.label })),
    // The deformation line shows only while the shape is deformed (the viewer adds it).
    notes: plot.notes.map((n) => n.text).filter((n) => n !== deform),
    callouts: plot.callouts.map((c) => ({ vertex: c.vertex, text: `${c.label}: ${c.text}` })),
  }
}

/** The viewer's data from one render's options per plot, all drawn with the automatic deformation. */
export function viewerData(input: {
  readonly summary: ResultSummary
  readonly study: Parameters<typeof studyTitle>[0]
  readonly finishedAt: string
  readonly generatedAt: string
  readonly renders: readonly RenderOptions[]
}): ViewerData {
  const first = input.renders[0]
  if (first === undefined) throw new Error("The viewer needs at least one plot.")
  const { positions, indices } = first.surface
  const box = boxOf(positions)
  const q = new Uint16Array(positions.length)
  for (let i = 0; i < positions.length; i++)
    q[i] = quantise(positions[i] ?? 0, box.min[i % 3] ?? 0, box.max[i % 3] ?? 0)
  const u = first.displacement ?? new Float32Array(positions.length)
  let maxU = 0
  for (const v of u) maxU = Math.max(maxU, Math.abs(v))
  const d = Int16Array.from(u, (v) => (maxU === 0 ? 0 : Math.round((v / maxU) * 32767)))
  const deformation = first.plot?.deformation ?? null
  const tokens = VIEWPORT_TOKENS.dark
  const s = input.summary
  return {
    title: studyTitle(input.study),
    finishedAt: input.finishedAt,
    generatedAt: input.generatedAt,
    verdict: { headline: s.verdict.headline, detail: s.verdict.detail },
    quality: {
      word: QUALITY_WORD[s.quality.badge],
      checks: s.quality.checks.map((c) => c.message),
    },
    vertices: positions.length / 3,
    triangles: indices.length / 3,
    box,
    positions: pack(q),
    indices: pack(Uint32Array.from(indices)),
    displacement: pack(d),
    maxDisplacement: maxU,
    deformScale: deformation?.scale ?? 1,
    deformNote:
      deformation === null ? `Deformation ×${formatNumber(1)}` : deformationNote(deformation),
    tSpan: T_SPAN,
    aboveT: ABOVE_T,
    colours: { background: tokens.top, above: tokens.above, edge: tokens.edge },
    camera: {
      ...viewBasisUp(first.view, first.up ?? "+Z"),
      worldUp: frameToModel(first.up ?? "+Z", [0, 0, 1]),
    },
    plots: input.renders.flatMap((r) => {
      const p = plotOf(r)
      return p === null ? [] : [p]
    }),
  }
}
