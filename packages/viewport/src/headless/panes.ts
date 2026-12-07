import { encodePng } from "./png"
import { type RenderedImage, type RenderOptions, renderImage } from "./render"
import { THEMES } from "./theme"

/*
 * Pictures side by side in one PNG (results.render compare): each pane is an ordinary render,
 * the panes share whatever their options share (one legend range, one camera via `fitAlso`).
 */

const DIVIDER_PX = 2

/** Render each pane and put them side by side, left to right, with a thin divider between. */
export function renderPanes(panes: readonly RenderOptions[]): RenderedImage {
  const images = panes.map(renderImage)
  const height = Math.max(...panes.map((p) => p.height))
  const width = panes.reduce((w, p) => w + p.width, 0) + DIVIDER_PX * (panes.length - 1)
  const rgb = new Uint8Array(width * height * 3)
  const edge = THEMES[panes[0]?.background ?? "dark"].edge
  for (let i = 0; i < rgb.length; i += 3) {
    rgb[i] = edge[0]
    rgb[i + 1] = edge[1]
    rgb[i + 2] = edge[2]
  }
  let x0 = 0
  panes.forEach((pane, k) => {
    const src = images[k]?.rgb ?? new Uint8Array(0)
    for (let y = 0; y < pane.height; y++)
      rgb.set(src.subarray(y * pane.width * 3, (y + 1) * pane.width * 3), (y * width + x0) * 3)
    x0 += pane.width + DIVIDER_PX
  })
  const all = images.map((i) => i.annotations)
  return {
    png: encodePng(rgb, width, height),
    rgb,
    annotations: {
      title: all.flatMap((a) => a.title),
      legend: all.at(-1)?.legend ?? null,
      callouts: all.flatMap((a) => a.callouts),
      notes: [...new Set(all.flatMap((a) => a.notes))],
      key: [...new Set(all.flatMap((a) => a.key))],
    },
  }
}
