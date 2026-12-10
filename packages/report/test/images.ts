import { type StaticSummary, singularName } from "@loadpath/contracts"
import { plotModel, summaryExtremes } from "@loadpath/viewport"
import { renderPng } from "@loadpath/viewport/headless"
import { bracket } from "../../viewport/test/headless/fixtures"

/*
 * The report's images rendered from the same summary the report prints, so a picture never
 * contradicts the text: the trusted von Mises field peaks at `peaks.vonMises.value` where the
 * summary says, each singularity is a hatched region around its `at`, the displacement peaks at
 * `peaks.displacement.value`, and the legend marks the material's yield.
 */

/** Radius (mm) of the excluded region drawn around each singularity. */
const SINGULAR_RADIUS = 4

export function fixtureImages(
  summary: StaticSummary,
  yieldStress: number | null,
  title: string,
): Record<string, Uint8Array> {
  const b = bracket(1)
  const n = b.surface.positions.length / 3
  const at = (i: number): [number, number, number] => {
    const p = (k: number) => b.surface.positions[i * 3 + k] ?? 0
    return [p(0), p(1), p(2)]
  }
  const trusted = new Uint8Array(n).fill(1)
  for (let i = 0; i < n; i++) {
    const p = at(i)
    if (
      summary.singularities.some(
        (s) => Math.hypot(...p.map((x, k) => x - (s.at[k] ?? 0))) < SINGULAR_RADIUS,
      )
    )
      trusted[i] = 0
  }
  const peak = summary.peaks.vonMises.value
  let rawPeak = 0
  for (let i = 0; i < n; i++) if (trusted[i] === 1) rawPeak = Math.max(rawPeak, b.vonMises[i] ?? 0)
  const scale = peak === null || rawPeak === 0 ? 1 : peak / rawPeak
  // Trusted stress scaled to the summary's peak; singular regions climb past it, as they do.
  const vonMises = Float32Array.from(b.vonMises, (v, i) =>
    trusted[i] === 1 ? v * scale : (peak ?? rawPeak) * 1.4,
  )
  let rawDisp = 0
  for (let i = 0; i < n; i++)
    rawDisp = Math.max(
      rawDisp,
      Math.hypot(b.displacement[i * 3] ?? 0, b.displacement[i * 3 + 2] ?? 0),
    )
  const dScale = (summary.peaks.displacement.value ?? rawDisp) / (rawDisp || 1)
  const magnitude = Float32Array.from({ length: n }, (_, i) =>
    Math.hypot(
      (b.displacement[i * 3] ?? 0) * dScale,
      (b.displacement[i * 3 + 1] ?? 0) * dScale,
      (b.displacement[i * 3 + 2] ?? 0) * dScale,
    ),
  )
  // Drawn undeformed, as the report's contours are.
  const common = {
    positions: b.surface.positions,
    yieldStrength: yieldStress,
    targetSafetyFactor: summary.peaks.safetyFactor.target,
    deformation: null,
  }
  const base = {
    surface: b.surface,
    view: "iso" as const,
    width: 1200,
    height: 760,
    background: "light" as const,
  }
  const setup = renderPng({
    ...base,
    plot: null,
    highlightFaces: [b.faces.uprightTop],
    glyphs: [{ kind: "load", faces: [b.faces.uprightTop], dir: [0, 0, -1] }],
    title,
  })
  if (summary.status === "refused") return { setup }
  return {
    vonMises: renderPng({
      ...base,
      plot: plotModel({
        ...common,
        field: "vonMises",
        values: vonMises,
        trusted,
        singularities: summary.singularities.map((s) => ({
          at: s.at,
          name: singularName(s),
          stress: s.stress,
        })),
        extremes: summaryExtremes("vonMises", summary.peaks),
      }),
      title,
    }),
    displacement: renderPng({
      ...base,
      plot: plotModel({
        ...common,
        field: "displacement",
        values: magnitude,
        trusted: null,
        extremes: summaryExtremes("displacement", summary.peaks),
      }),
      title,
    }),
    setup,
  }
}
