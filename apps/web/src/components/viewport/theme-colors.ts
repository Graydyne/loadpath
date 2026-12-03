import { VIEWPORT_TOKENS } from "@loadpath/viewport"
import type { PartPalette } from "@loadpath/viewport/three"

export interface ViewportColors {
  readonly part: PartPalette
  readonly edge: string
  readonly fixture: string
  readonly load: string
  readonly agent: string
  readonly grid: string
  readonly gridMajor: string
  readonly cube: {
    readonly face: string
    readonly ink: string
    readonly line: string
    readonly hover: string
  }
  /** Triad axis colours, X Y Z. */
  readonly axes: readonly [string, string, string]
}

/** The viewport colours for a theme, from the tokens the CSS variables are generated from. */
export function viewportColors(theme: "dark" | "light"): ViewportColors {
  const t = VIEWPORT_TOKENS[theme]
  return {
    part: {
      base: t.part,
      hover: t.hover,
      selected: t.selected,
      agent: t.agent,
      preview: t.preview,
      meshLine: t.mesh,
      above: t.above,
    },
    edge: t.edge,
    fixture: t.fixture,
    load: t.load,
    agent: t.agent,
    grid: t.grid,
    gridMajor: t.gridMajor,
    // drei lights the cube's faces, so its tokens are set darker than they show: a light-theme
    // face at the overlay white renders near the viewport grey and disappears.
    cube: { face: t.cube, ink: t.cubeInk, line: t.cubeLine, hover: t.selected },
    axes: [t.axisX, t.axisY, t.axisZ],
  }
}
