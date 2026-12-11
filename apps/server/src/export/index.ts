import {
  EXPORT_PLOTS,
  type LoadpathError,
  type PlacedRender,
  type ResultExportFormat,
  formatCount,
  loadpathError,
} from "@loadpath/contracts"
import type { ExportedFile, PackedTessellation } from "@loadpath/session-core"
import { type RenderOptions, renderImage } from "@loadpath/viewport/headless"
import { Result } from "effect"
import { type RunResults, noSolution } from "../results.ts"
import { renderInput } from "../results/render.ts"
import { encodeGif } from "./gif.ts"
import { pngPixels } from "./png-pixels.ts"
import { viewerData } from "./viewer-data.ts"
import { viewerHtml } from "./viewer-page.ts"
import { writeVtu } from "./vtu.ts"

/*
 * results.export on this machine: the last run as an HTML viewer, a VTU file or a GIF. The viewer
 * and the GIF are drawn from the same render inputs as results.render, so their legends, colours
 * and callouts are the PNG's.
 */

/** Frames in one deformation cycle of the GIF, and how long each shows (hundredths of a second). */
export const GIF_FRAMES = 24
const GIF_DELAY_CS = 6
const GIF_SIZE = { width: 640, height: 480 } as const

type Plot = (typeof EXPORT_PLOTS)[number]

const failed = (what: string, error: unknown): LoadpathError =>
  loadpathError(
    "RenderFailed",
    `The ${what} could not be made: ${error instanceof Error ? error.message : String(error)}.`,
    "Try another format; results.summary and results.render still work.",
  )

const options = (
  results: RunResults,
  tessellation: PackedTessellation,
  field: Plot,
  size: { width: number; height: number },
): Result.Result<RenderOptions, LoadpathError> => {
  const command: PlacedRender = { cmd: "results.render", field, deformed: "auto", ...size }
  return renderInput(command, results.study, tessellation, results)
}

const viewer = (
  results: RunResults,
  tessellation: PackedTessellation,
  generatedAt: string,
): Result.Result<ExportedFile, LoadpathError> => {
  const renders = EXPORT_PLOTS.flatMap((field) => {
    // A material without a yield strength has no safety factor plot, a run without plasticity
    // no plastic strain plot: the viewer leaves them out.
    const r = options(results, tessellation, field, { width: 800, height: 600 })
    return Result.isSuccess(r) ? [r.success] : []
  })
  if (renders.length === 0) return Result.fail(noSolution(results.analysis.summary))
  const data = viewerData({
    summary: results.analysis.summary,
    study: results.study,
    finishedAt: results.finishedAt,
    generatedAt,
    renders,
  })
  return Result.succeed({
    bytes: new TextEncoder().encode(viewerHtml(data)),
    note: `An HTML page with the part, ${renders.length} plots, the legend and the verdict; open it in any browser, offline.`,
  })
}

const vtu = (results: RunResults): Result.Result<ExportedFile, LoadpathError> => {
  const solution = results.analysis.solution
  if (solution === null) return Result.fail(noSolution(results.analysis.summary))
  const { mesh, result } = solution.solved
  const bytes = writeVtu({
    nodes: mesh.nodes,
    elements: mesh.elements,
    fields: [
      { name: "von Mises (MPa)", components: 1, values: result.vonMises },
      { name: "displacement (mm)", components: 3, values: result.displacement },
      {
        name: "displacement magnitude (mm)",
        components: 1,
        values: solution.displacementMagnitude,
      },
      { name: "principal stress (MPa)", components: 3, values: result.principal },
      { name: "element von Mises (MPa)", components: 1, values: solution.vonMisesElement },
      ...(solution.safetyFactor === null
        ? []
        : [{ name: "safety factor", components: 1 as const, values: solution.safetyFactor }]),
      { name: "error estimate", components: 1, values: solution.error },
      ...(solution.plasticStrain === null
        ? []
        : [
            {
              name: "equivalent plastic strain",
              components: 1 as const,
              values: solution.plasticStrain,
            },
          ]),
      { name: "trusted", components: 1, values: solution.trusted, type: "UInt8" },
    ],
  })
  return Result.succeed({
    bytes,
    note: `The solved mesh (${formatCount(mesh.elements.length / 10)} quadratic tetrahedra) and every nodal field, for ParaView.`,
  })
}

const scaled = (u: Float32Array, f: number): Float32Array => u.map((v) => v * f)

const gif = (
  results: RunResults,
  tessellation: PackedTessellation,
  field: Plot,
): Result.Result<ExportedFile, LoadpathError> =>
  Result.flatMap(options(results, tessellation, field, GIF_SIZE), (base) => {
    const full = base.displacement
    if (full === undefined) return Result.fail(noSolution(results.analysis.summary))
    try {
      // One cycle: rest, the full deformed shape, back; one camera fitted to the full shape.
      const frames = Array.from({ length: GIF_FRAMES }, (_, k) => {
        const f = (1 - Math.cos((2 * Math.PI * k) / GIF_FRAMES)) / 2
        const png = renderImage({ ...base, displacement: scaled(full, f), fitDisplacement: full })
        return pngPixels(png.png)
      })
      return Result.succeed({
        bytes: encodeGif(frames, GIF_DELAY_CS),
        frames: GIF_FRAMES,
        note: `The deformation looping, ${GIF_FRAMES} frames, ${base.plot?.heading ?? field} on the part.`,
      })
    } catch (error) {
      return Result.fail(failed("animation", error))
    }
  })

/** One results.export file. */
export function exportFile(
  results: RunResults,
  tessellation: PackedTessellation,
  input: {
    readonly format: ResultExportFormat
    readonly field: Plot
    readonly generatedAt: string
  },
): Result.Result<ExportedFile, LoadpathError> {
  switch (input.format) {
    case "viewer":
      try {
        return viewer(results, tessellation, input.generatedAt)
      } catch (error) {
        return Result.fail(failed("viewer", error))
      }
    case "vtu":
      return vtu(results)
    case "gif":
      return gif(results, tessellation, input.field)
  }
}
