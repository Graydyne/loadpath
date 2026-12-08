/*
 * The macOS installer window: the Finder window a mounted Loadpath DMG opens with, the artwork
 * behind it, and the check that electron-builder's `dmg` config (apps/desktop/package.json) agrees
 * with both. One layout feeds the artwork (packaging/brand/dmg-background.ts) and is held equal
 * to the config by packaging/test/dmg.test.ts, so the icons always sit on the arrow's ends.
 */
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { AGENT_PATH, ENGINEER_PATH } from "../../packages/brand/src/index.ts"
import { themeTokens } from "./brand-tokens.ts"

type Point = { readonly x: number; readonly y: number }
type Rect = {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

/**
 * The window in points. electron-builder sizes it from the 1x background (it ignores
 * `dmg.window` once a background is set), and Finder counts its title bar in that size, then
 * takes the path and status bars from the bottom too when the user shows them (a global Finder
 * setting the DMG cannot turn off). So everything that matters sits in the top `safeHeight`.
 * Icon positions are icon centres.
 */
export const DMG_WINDOW = {
  width: 640,
  height: 400,
  safeHeight: 400 - 28 - 56,
  iconSize: 128,
  app: { x: 180, y: 184 },
  applications: { x: 460, y: 184 },
  /** The light sheet the icons stand on (see dmgBackgroundSvg). */
  sheet: { x: 40, y: 84, width: 560, height: 220 },
} as const satisfies {
  width: number
  height: number
  safeHeight: number
  iconSize: number
  app: Point
  applications: Point
  sheet: Rect
}

/** The artwork's checked-in source, written by packaging/brand/dmg-background.ts. */
export const DMG_SOURCE = join(import.meta.dirname, "..", "brand", "dmg-background.svg")

/** Background file names in apps/desktop/build (electron-builder's buildResources). */
export const DMG_BACKGROUND = { x1: "background.png", x2: "background@2x.png" } as const

/** The one line of text in the window. */
export const DMG_INSTRUCTION = "Drag Loadpath to Applications"

/** Finder draws an icon's name under it; keep this much room below an icon. */
const LABEL_ROOM = 28

export type DmgPalette = {
  /** The window's graphite, top and bottom, and the line of text on it. */
  readonly frameTop: string
  readonly frameBottom: string
  readonly text: string
  /** The sheet, top and bottom, its edge and its grid. */
  readonly sheetTop: string
  readonly sheetBottom: string
  readonly sheetEdge: string
  readonly rule: string
  readonly arrow: string
  /** The mark's two brackets, as drawn on a light ground. */
  readonly ink: string
  readonly agent: string
}

/** The palette from the app's tokens: the dark theme's graphite around the light theme's sheet. */
export const dmgPalette = (): DmgPalette => {
  const dark = themeTokens('[data-theme="dark"]')
  const light = themeTokens('[data-theme="light"]')
  return {
    frameTop: dark("surface-2"),
    frameBottom: dark("canvas"),
    text: dark("ink-1"),
    sheetTop: light("surface-3"),
    sheetBottom: light("surface-4"),
    sheetEdge: light("hairline-3"),
    rule: light("hairline-2"),
    arrow: light("ink-4"),
    ink: light("ink-1"),
    agent: light("agent"),
  }
}

/**
 * The window artwork at 1x (rasterise at 2x for Retina): graphite, the instruction, and a light
 * drawing sheet the two icons stand on. The sheet is there because Finder draws icon names in
 * black on any background picture, in dark mode too, so they need a light ground to be read.
 * Every straight edge sits on a whole or half pixel at 1x, so both scales are sharp.
 */
export const dmgBackgroundSvg = (p: DmgPalette): string => {
  const { width: w, height: h, iconSize, app, applications, sheet } = DMG_WINDOW
  // One quiet arrow across the gap between the icons, from a dot, like a load on a drawing.
  const gap = 30
  const x0 = app.x + iconSize / 2 + gap
  const x1 = applications.x - iconSize / 2 - gap
  const y = app.y + 0.5
  // A 20pt grid from the sheet's corner: the icon centres sit on its crossings and the arrow on
  // one of its lines. The mark, at its 16px design size (every edge on a whole pixel), sits in
  // the last cell but one of the bottom-right corner, where a drawing keeps its title block.
  const cell = 20
  const mark = 16
  const markX = sheet.x + sheet.width - 2 * cell + (cell - mark) / 2
  const markY = sheet.y + sheet.height - 2 * cell + (cell - mark) / 2
  const r = 12
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="frame" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${p.frameTop}"/>
      <stop offset="1" stop-color="${p.frameBottom}"/>
    </linearGradient>
    <linearGradient id="sheet" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="${p.sheetTop}"/>
      <stop offset="1" stop-color="${p.sheetBottom}"/>
    </linearGradient>
    <pattern id="grid" width="${cell}" height="${cell}" patternUnits="userSpaceOnUse" x="${sheet.x}" y="${sheet.y}">
      <path d="M0 0.5H${cell}M0.5 0V${cell}" stroke="${p.rule}" stroke-width="1" fill="none"/>
    </pattern>
    <filter id="lift" x="-10%" y="-10%" width="120%" height="130%">
      <feDropShadow dx="0" dy="8" stdDeviation="12" flood-color="#000000" flood-opacity="0.45"/>
    </filter>
    <clipPath id="sheet-clip">
      <rect x="${sheet.x}" y="${sheet.y}" width="${sheet.width}" height="${sheet.height}" rx="${r}"/>
    </clipPath>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#frame)"/>
  <text x="${w / 2}" y="${sheet.y - 30}" text-anchor="middle" font-family="Inter" font-size="15" font-weight="500" letter-spacing="-0.15" fill="${p.text}">${DMG_INSTRUCTION}</text>
  <rect x="${sheet.x}" y="${sheet.y}" width="${sheet.width}" height="${sheet.height}" rx="${r}" fill="url(#sheet)" filter="url(#lift)"/>
  <rect x="${sheet.x}" y="${sheet.y}" width="${sheet.width}" height="${sheet.height}" fill="url(#grid)" clip-path="url(#sheet-clip)" opacity="0.5"/>
  <rect x="${sheet.x + 0.5}" y="${sheet.y + 0.5}" width="${sheet.width - 1}" height="${sheet.height - 1}" rx="${r - 0.5}" fill="none" stroke="${p.sheetEdge}" stroke-width="1"/>
  <g stroke="${p.arrow}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none">
    <path d="M${x0} ${y}H${x1}"/>
    <path d="M${x1 - 7} ${y - 7}L${x1} ${y}L${x1 - 7} ${y + 7}"/>
  </g>
  <circle cx="${x0}" cy="${y}" r="2.5" fill="${p.arrow}"/>
  <g transform="translate(${markX} ${markY})">
    <path d="${ENGINEER_PATH}" fill="${p.ink}" transform="scale(${mark / 24})"/>
    <path d="${AGENT_PATH}" fill="${p.agent}" transform="scale(${mark / 24})"/>
  </g>
</svg>
`
}

/** A PNG's pixel size, from its IHDR chunk. */
export const pngSize = (png: Buffer): { width: number; height: number } => {
  if (png.toString("latin1", 12, 16) !== "IHDR") throw new Error("not a PNG")
  return { width: png.readUInt32BE(16), height: png.readUInt32BE(20) }
}

type Content = { x?: unknown; y?: unknown; type?: unknown; path?: unknown }

/**
 * Everything wrong with electron-builder's `dmg` config against the window above, one line each:
 * missing or mis-sized backgrounds, icons off the artwork or outside the window.
 */
export const dmgConfigProblems = (dmg: unknown, buildResources: string): string[] => {
  if (typeof dmg !== "object" || dmg === null) return ["build.dmg is missing"]
  const config = dmg as Record<string, unknown>
  const problems: string[] = []
  const { width, height, iconSize } = DMG_WINDOW

  if (config.background !== DMG_BACKGROUND.x1)
    problems.push(`dmg.background must be "${DMG_BACKGROUND.x1}" (in ${buildResources})`)
  if (config.window !== undefined)
    problems.push(
      "dmg.window is ignored when a background is set (the 1x background is the window size): remove it",
    )
  if (config.iconSize !== iconSize) problems.push(`dmg.iconSize must be ${iconSize}`)

  const one = join(buildResources, DMG_BACKGROUND.x1)
  const two = join(buildResources, DMG_BACKGROUND.x2)
  for (const file of [one, two])
    if (!existsSync(file))
      problems.push(`missing ${file} (make it with node packaging/brand/dmg-background.ts)`)
  if (existsSync(one) && existsSync(two)) {
    const a = pngSize(readFileSync(one))
    const b = pngSize(readFileSync(two))
    if (a.width !== width || a.height !== height)
      problems.push(`${DMG_BACKGROUND.x1} is ${a.width}x${a.height}, not ${width}x${height}`)
    if (b.width !== a.width * 2 || b.height !== a.height * 2)
      problems.push(
        `${DMG_BACKGROUND.x2} is ${b.width}x${b.height}, not twice ${DMG_BACKGROUND.x1}`,
      )
  }

  const contents = Array.isArray(config.contents) ? (config.contents as Content[]) : []
  const app = contents.find((c) => c.type === "file")
  const link = contents.find((c) => c.type === "link")
  if (contents.length !== 2 || app === undefined || link === undefined)
    problems.push("dmg.contents must hold the app (type file) and the Applications link")
  if (link !== undefined && link.path !== "/Applications")
    problems.push("the dmg.contents link must point at /Applications")
  for (const [name, item, want] of [
    ["app", app, DMG_WINDOW.app],
    ["Applications", link, DMG_WINDOW.applications],
  ] as const) {
    if (item === undefined) continue
    const { x, y } = item
    if (typeof x !== "number" || typeof y !== "number") {
      problems.push(`the ${name} icon has no x and y`)
      continue
    }
    if (x !== want.x || y !== want.y)
      problems.push(`the ${name} icon is at ${x},${y}; the artwork puts it at ${want.x},${want.y}`)
    const half = iconSize / 2
    const { safeHeight, sheet } = DMG_WINDOW
    if (x - half < 0 || x + half > width || y - half < 0 || y + half + LABEL_ROOM > safeHeight)
      problems.push(
        `the ${name} icon at ${x},${y} and its name do not fit in the window's top ${width}x${safeHeight}`,
      )
    if (
      x - half < sheet.x ||
      x + half > sheet.x + sheet.width ||
      y - half < sheet.y ||
      y + half + LABEL_ROOM > sheet.y + sheet.height
    )
      problems.push(`the ${name} icon at ${x},${y} and its name are not on the light sheet`)
  }
  return problems
}
