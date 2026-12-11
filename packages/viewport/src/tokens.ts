/**
 * Viewport colours, the single source for the app (three.js materials and CSS, through the
 * generated `tokens.css`) and the headless PNG renderer. Edit here, then run
 * `node packages/viewport/scripts/generate-tokens.ts`; a test fails while `tokens.css` is stale.
 */

type Hex = `#${string}`

export interface ViewportTokens {
  /** Viewport background gradient. */
  readonly top: Hex
  readonly bottom: Hex
  readonly grid: Hex
  readonly gridMajor: Hex
  readonly part: Hex
  readonly edge: Hex
  readonly mesh: Hex
  readonly hover: Hex
  /** Selection, picked faces, the cube's hover. */
  readonly selected: Hex
  readonly preview: Hex
  /** Values above the legend range; excluded singular regions are hatched from it. */
  readonly above: Hex
  /** The undeformed shape's outline, drawn over a deformed result. */
  readonly ghost: Hex
  /** The view cube's faces (top; the sides are shaded darker), labels and outline. */
  readonly cube: Hex
  readonly cubeInk: Hex
  readonly cubeLine: Hex
  /** The round well the view cube sits in, so the grid never runs behind it. */
  readonly cubeWell: Hex
  readonly axisX: Hex
  readonly axisY: Hex
  readonly axisZ: Hex
  /** The agent's highlight on the part. Must equal the app's `--agent` (a web test checks it). */
  readonly agent: Hex
  readonly fixture: Hex
  readonly load: Hex
  /** Heat boundaries: temperatures, convection, heat flux and power, radiation. */
  readonly thermal: Hex
  /** Fail and the yield arrow. */
  readonly fail: Hex
}

export const VIEWPORT_TOKENS: Record<"dark" | "light", ViewportTokens> = {
  dark: {
    top: "#2e3440",
    bottom: "#2e3440",
    grid: "#3b414c",
    gridMajor: "#494f5a",
    part: "#a6a8ae",
    edge: "#07070a",
    mesh: "#1b1b1f",
    hover: "#ffffff",
    selected: "#4c8dff",
    preview: "#9cc4ff",
    above: "#7a808c",
    ghost: "#eceff4",
    cube: "#eceff4",
    cubeInk: "#262a32",
    cubeLine: "#555e6e",
    cubeWell: "#262b35",
    axisX: "#e5484d",
    axisY: "#30a46c",
    axisZ: "#3e8cf0",
    agent: "#a78bfa",
    fixture: "#3ecf8e",
    load: "#d65bf0",
    thermal: "#ff8a3d",
    fail: "#ff6b6b",
  },
  light: {
    top: "#f4f4f6",
    bottom: "#d6d8de",
    grid: "#c1c3ca",
    gridMajor: "#abafb8",
    part: "#b9bcc3",
    edge: "#18181b",
    mesh: "#3a3c44",
    hover: "#ffffff",
    selected: "#2678da",
    preview: "#4c8dff",
    above: "#8d9099",
    ghost: "#262a32",
    cube: "#eceff4",
    cubeInk: "#262a32",
    cubeLine: "#4b5262",
    cubeWell: "#ffffff",
    axisX: "#d64347",
    axisY: "#268859",
    axisZ: "#3478d0",
    agent: "#7c3aed",
    fixture: "#0e8959",
    load: "#b23fd0",
    thermal: "#b84a00",
    fail: "#c42b2b",
  },
}

/** The CSS variable each token is published as; `agent` stays the app's own `--agent`. */
const CSS_NAMES: Record<Exclude<keyof ViewportTokens, "agent">, string> = {
  top: "--vp-top",
  bottom: "--vp-bottom",
  grid: "--vp-grid",
  gridMajor: "--vp-grid-major",
  part: "--vp-part",
  edge: "--vp-edge",
  mesh: "--vp-mesh",
  hover: "--vp-hover",
  selected: "--vp-selected",
  preview: "--vp-preview",
  above: "--vp-above",
  ghost: "--vp-ghost",
  cube: "--vp-cube",
  cubeInk: "--vp-cube-ink",
  cubeLine: "--vp-cube-line",
  cubeWell: "--vp-cube-well",
  axisX: "--vp-axis-x",
  axisY: "--vp-axis-y",
  axisZ: "--vp-axis-z",
  fixture: "--fixture",
  load: "--load",
  thermal: "--thermal",
  fail: "--fail",
}

const isPublished = (key: string): key is keyof typeof CSS_NAMES => Object.hasOwn(CSS_NAMES, key)

const cssBlock = (theme: "dark" | "light") =>
  Object.entries(CSS_NAMES)
    .flatMap(([key, name]) =>
      isPublished(key) ? [`  ${name}: ${VIEWPORT_TOKENS[theme][key]};`] : [],
    )
    .join("\n")

/** The contents of `tokens.css`, which apps/web/src/styles.css imports. */
export function viewportTokensCss(): string {
  return `/* Generated from packages/viewport/src/tokens.ts by scripts/generate-tokens.ts. Do not edit. */

:root,
[data-theme="dark"] {
${cssBlock("dark")}
}

[data-theme="light"] {
${cssBlock("light")}
}
`
}
