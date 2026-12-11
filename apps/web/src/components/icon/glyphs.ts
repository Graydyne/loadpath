/*
 * Loadpath's own glyphs, for meanings lucide has no icon for: supports, loads, result plots,
 * probe, mesh and material. Drawn for this project from the engineering symbols (a fixed support
 * is a block on hatched ground, a roller a block on circles, a force an arrow onto a face), on
 * lucide's grid: 24 × 24, 2px from the edge, 2px centred strokes, round caps and joins, at least
 * 2px between elements, 2px corner radius on shapes 8px or larger. No fills.
 *
 * The support or load symbol is drawn in its convention colour (--fixture, --load), the part it
 * acts on in the surrounding ink, as the viewport draws them.
 *
 * Pure data with no imports, so tests and scripts can read it in Node.
 */

type Attrs = Readonly<Record<string, string | number>>
export type GlyphNode = readonly (readonly [tag: "path" | "circle" | "rect", attrs: Attrs])[]

const FIX = { stroke: "var(--fixture)" }
const LOAD = { stroke: "var(--load)" }
const HEAT = { stroke: "var(--thermal)" }

/** The face a load acts on: a slab along the bottom of the grid. */
const SLAB = ["rect", { x: 3, y: 16, width: 18, height: 5, rx: 1 }] as const

export const GLYPHS = {
  fixed: [
    ["path", { d: "M6 15V6a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v9" }],
    ["path", { d: "M3 15h18M8 15l-3 5M13 15l-3 5M18 15l-3 5", ...FIX }],
  ],
  roller: [
    ["rect", { x: 4, y: 4, width: 16, height: 8, rx: 2 }],
    ["circle", { cx: 8, cy: 15, r: 2, ...FIX }],
    ["circle", { cx: 16, cy: 15, r: 2, ...FIX }],
    ["path", { d: "M3 19h18", ...FIX }],
  ],
  hinge: [
    ["circle", { cx: 12, cy: 6, r: 3 }],
    ["path", { d: "M10.5 8.6 5 18M13.5 8.6 19 18M3 18h18", ...FIX }],
  ],
  force: [SLAB, ["path", { d: "M12 3v10M8 9l4 4 4-4", ...LOAD }]],
  pressure: [
    SLAB,
    ["path", { d: "M5 4v9M3 11l2 2 2-2M12 4v9M10 11l2 2 2-2M19 4v9M17 11l2 2 2-2", ...LOAD }],
  ],
  gravity: [
    ["rect", { x: 5, y: 3, width: 14, height: 10, rx: 2 }],
    ["path", { d: "M12 13v8M8 17l4 4 4-4", ...LOAD }],
  ],
  bearing: [
    ["path", { d: "M4 12a8 8 0 0 0 16 0" }],
    ["path", { d: "M12 3v12M8 11l4 4 4-4", ...LOAD }],
  ],
  remote: [
    SLAB,
    ["circle", { cx: 17, cy: 5, r: 2, ...LOAD }],
    ["path", { d: "M15.6 6.4 7 13M17 7.5V13", ...LOAD }],
  ],
  // Heat boundaries, in the thermal colour: what heats or cools the part.
  "thermal-temperature": [
    SLAB,
    ["path", { d: "M10 10.5V5a2 2 0 1 1 4 0v5.5", ...HEAT }],
    ["path", { d: "M12 7v4", ...HEAT }],
  ],
  "thermal-convection": [
    SLAB,
    ["path", { d: "M6 13c-1.5-1.5 1.5-3 0-4.5S7.5 5.5 6 4", ...HEAT }],
    ["path", { d: "M12 13c-1.5-1.5 1.5-3 0-4.5S13.5 5.5 12 4", ...HEAT }],
    ["path", { d: "M18 13c-1.5-1.5 1.5-3 0-4.5S19.5 5.5 18 4", ...HEAT }],
  ],
  "thermal-flux": [SLAB, ["path", { d: "M8 3v10M6 11l2 2 2-2M16 3v10M14 11l2 2 2-2", ...HEAT }]],
  "thermal-power": [
    ["rect", { x: 3, y: 5, width: 18, height: 14, rx: 2 }],
    ["path", { d: "M6 12h2l2-3 4 6 2-3h2", ...HEAT }],
  ],
  "thermal-radiation": [SLAB, ["path", { d: "M12 12V3M8 12 5 6M16 12l3-6", ...HEAT }]],
  // Result plots of a heat solve, in ink.
  "plot-temperature": [
    ["path", { d: "M10 13.5V5a2 2 0 1 1 4 0v8.5a4 4 0 1 1-4 0" }],
    ["path", { d: "M12 9v6" }],
  ],
  "plot-heat-flux": [
    ["rect", { x: 7, y: 3, width: 10, height: 18, rx: 2 }],
    ["path", { d: "M3 8h18M18 5l3 3-3 3M3 16h18M18 13l3 3-3 3" }],
  ],
  material: [
    ["rect", { x: 3, y: 3, width: 18, height: 18, rx: 2 }],
    ["path", { d: "M3 13 13 3M5 19 19 5M11 21l10-10" }],
  ],
  mesh: [
    ["rect", { x: 3, y: 3, width: 18, height: 18, rx: 2 }],
    ["path", { d: "M3 12h18M12 3v18M3 12l9-9M12 21l9-9" }],
  ],
  "mesh-control": [
    ["rect", { x: 3, y: 3, width: 18, height: 18, rx: 2 }],
    ["path", { d: "M3 12h18M12 3v18M16.5 3v9M12 7.5h9" }],
  ],
  stress: [
    [
      "path",
      {
        d: "M3 5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v8h8a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
      },
    ],
    ["path", { d: "M8 13a3 3 0 0 0 3 3M5 13a6 6 0 0 0 6 6" }],
  ],
  displacement: [
    ["path", { d: "M4 4v16M4 8c6 0 10 2 13 6" }],
    ["path", { d: "M20 4v9M17.5 10.5 20 13l2-2.5" }],
  ],
  deformed: [
    ["path", { d: "M4 4v16M4 8c6 0 11 3 15 9" }],
    ["path", { d: "M10 8h2M15 8h2M20 8h0" }],
  ],
  probe: [
    ["circle", { cx: 6, cy: 18, r: 3 }],
    ["path", { d: "m8.5 15.5 4-4" }],
    ["rect", { x: 12, y: 3, width: 10, height: 8, rx: 2 }],
    ["path", { d: "M15 7h4" }],
  ],
  colormap: [
    ["rect", { x: 5, y: 3, width: 7, height: 18, rx: 2 }],
    ["path", { d: "M5 9h7M5 15h7M15 6h4M15 12h4M15 18h4" }],
  ],
} as const satisfies Record<string, GlyphNode>

export type GlyphName = keyof typeof GLYPHS
