import { VIEWPORT_TOKENS } from "@loadpath/viewport"
import type { PartPalette } from "@loadpath/viewport/three"

export interface ViewportColors {
  readonly part: PartPalette
  readonly edge: string
  /** The undeformed shape's outline over a deformed result. */
  readonly ghost: string
  readonly fixture: string
  readonly load: string
  /** Heat boundaries. */
  readonly thermal: string
  /** Selection: picked faces, and the open panel's draft glyphs. */
  readonly selected: string
  /** Mesh controls (refined regions). */
  readonly mesh: string
  /** Faces and outlines shown before they are picked: a hovered row, chip or body. */
  readonly preview: string
  readonly agent: string
  readonly grid: string
  readonly gridMajor: string
  readonly cube: {
    readonly face: string
    readonly ink: string
    readonly line: string
    readonly hover: string
    readonly well: string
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
    ghost: t.ghost,
    fixture: t.fixture,
    load: t.load,
    thermal: t.thermal,
    selected: t.selected,
    mesh: t.mesh,
    preview: t.preview,
    agent: t.agent,
    grid: t.grid,
    gridMajor: t.gridMajor,
    cube: { face: t.cube, ink: t.cubeInk, line: t.cubeLine, hover: t.selected, well: t.cubeWell },
    axes: [t.axisX, t.axisY, t.axisZ],
  }
}
