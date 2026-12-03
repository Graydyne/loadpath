/*
 * Writes every Loadpath brand file from one source: the mark geometry in @loadpath/brand
 * (packages/brand) and the colour tokens in apps/web/src/styles.css.
 *
 *   node packaging/brand/generate.ts
 *
 * Outputs (committed, so builds never need the tools below):
 *   apps/web/public/brand/   mark and wordmark SVGs, favicon.svg, favicon-32.png, apple-touch-icon.png
 *   apps/desktop/build/      icon.png (1024), icon.icns, icon.ico (electron-builder buildResources)
 *
 * Needs rsvg-convert (`.tools/env/bin`, or PATH) to rasterise, and macOS `iconutil` for the .icns.
 */

import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
// Relative path: this script runs under plain Node, outside any workspace package.
import {
  AGENT_PATH,
  ENGINEER_PATH,
  MARK_VIEWBOX,
  WORDMARK,
  markSvg,
} from "../../packages/brand/src/index.ts"

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..")
const web = join(repo, "apps", "web")
const brandDir = join(web, "public", "brand")
const desktopDir = join(repo, "apps", "desktop", "build")

// ---------------------------------------------------------------- tokens

const css = readFileSync(join(web, "src", "styles.css"), "utf8")

function tokens(selector: string): (name: string) => string {
  const start = css.indexOf(`${selector} {`)
  if (start < 0) throw new Error(`no ${selector} block in styles.css`)
  const body = css.slice(start, css.indexOf("\n}", start))
  return (name) => {
    const m = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6});`).exec(body)
    if (!m?.[1]) throw new Error(`--${name} is not a hex colour in ${selector}`)
    return m[1]
  }
}

interface Theme {
  readonly ink: string
  readonly agent: string
  readonly canvas: string
}

const dark: Theme = (() => {
  const t = tokens('[data-theme="dark"]')
  return { ink: t("ink-1"), agent: t("agent"), canvas: t("canvas") }
})()
const light: Theme = (() => {
  const t = tokens('[data-theme="light"]')
  return { ink: t("ink-1"), agent: t("agent"), canvas: t("canvas") }
})()

// ---------------------------------------------------------------- svg

const markBody = (ink: string, agent: string) =>
  `<path d="${ENGINEER_PATH}" fill="${ink}"/><path d="${AGENT_PATH}" fill="${agent}"/>`

const markFile = (theme: Theme, tone: "color" | "mono") =>
  `${markSvg(
    tone === "color"
      ? { tone, inkColor: theme.ink, agentColor: theme.agent }
      : { tone, inkColor: theme.ink },
  )}\n`

const font = readFileSync(
  join(
    web,
    "node_modules",
    "@fontsource-variable",
    "inter",
    "files",
    "inter-latin-wght-normal.woff2",
  ),
).toString("base64")

/** Lockup with Inter embedded, so it renders the same in any browser without the font installed. */
const wordmarkFile = ({ ink, agent }: Theme, tone: "color" | "mono") =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${WORDMARK.width * 2}" height="48" viewBox="0 0 ${WORDMARK.width} 24">` +
  `<defs><style>@font-face{font-family:"Loadpath Inter";font-weight:100 900;src:url(data:font/woff2;base64,${font}) format("woff2")}</style></defs>` +
  markBody(ink, tone === "color" ? agent : ink) +
  `<text x="${WORDMARK.x}" y="${WORDMARK.baseline}" font-family="'Loadpath Inter', Inter, system-ui, sans-serif" font-size="${WORDMARK.fontSize}" font-weight="${WORDMARK.fontWeight}" fill="${ink}">${WORDMARK.text}</text>` +
  `</svg>\n`

/** Browser tab icon: follows the viewer's colour scheme, like the app's two themes. */
const faviconSvg =
  `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="${MARK_VIEWBOX}">` +
  `<style>.e{fill:${light.ink}}.a{fill:${light.agent}}` +
  `@media (prefers-color-scheme:dark){.e{fill:${dark.ink}}.a{fill:${dark.agent}}}</style>` +
  `<path class="e" d="${ENGINEER_PATH}"/><path class="a" d="${AGENT_PATH}"/></svg>\n`

/** macOS squircle (superellipse, n = 5) inside the 1024 canvas with Apple's 100px margin. */
function squircle(cx = 512, cy = 512, r = 412, n = 5, steps = 256): string {
  const pts: string[] = []
  for (let i = 0; i < steps; i++) {
    const a = (2 * Math.PI * i) / steps
    const c = Math.cos(a)
    const s = Math.sin(a)
    const x = cx + r * Math.sign(c) * Math.abs(c) ** (2 / n)
    const y = cy + r * Math.sign(s) * Math.abs(s) ** (2 / n)
    pts.push(`${x.toFixed(2)} ${y.toFixed(2)}`)
  }
  return `M${pts.join("L")}Z`
}

const GRAPHITE_TOP = "#34343a"
const GRAPHITE_BOTTOM = "#141417"

/** Graphite plate with the dark-theme mark; `shape` is the squircle or a full-bleed square. */
const iconSvg = (shape: "squircle" | "square") => {
  const plate = shape === "squircle" ? squircle() : "M0 0h1024v1024H0z"
  const shadow =
    shape === "squircle"
      ? `<filter id="s" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="12" stdDeviation="14" flood-color="#000" flood-opacity=".28"/></filter>`
      : ""
  const rim =
    shape === "squircle"
      ? `<path d="${plate}" fill="none" stroke="#ffffff" stroke-opacity=".14" stroke-width="4"/>`
      : ""
  // The mark spans 18 of its 24 units; at scale 21.333 it is 384px, about 47% of the plate.
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><defs>` +
    `<linearGradient id="g" x1="0" y1="100" x2="0" y2="924" gradientUnits="userSpaceOnUse">` +
    `<stop offset="0" stop-color="${GRAPHITE_TOP}"/><stop offset="1" stop-color="${GRAPHITE_BOTTOM}"/></linearGradient>${shadow}</defs>` +
    `<path d="${plate}" fill="url(#g)"${shadow ? ' filter="url(#s)"' : ""}/>${rim}` +
    `<g transform="translate(256 256) scale(21.333)">${markBody(dark.ink, dark.agent)}</g></svg>\n`
  )
}

/** Small favicon PNG: the mark on a graphite tile so it reads on light and dark tabs alike. */
const tileSvg =
  `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">` +
  `<rect width="32" height="32" rx="7" fill="${GRAPHITE_BOTTOM}"/>` +
  `<g transform="translate(4 4)">${markBody(dark.ink, dark.agent)}</g></svg>\n`

// ---------------------------------------------------------------- raster

function tool(name: string): string {
  const local = join(repo, ".tools", "env", "bin", name)
  if (existsSync(local)) return local
  try {
    return execFileSync("which", [name], { encoding: "utf8" }).trim()
  } catch {
    throw new Error(`${name} not found in .tools/env/bin or on PATH`)
  }
}

const rsvg = tool("rsvg-convert")
const tmp = mkdtempSync(join(tmpdir(), "loadpath-brand-"))

function png(svg: string, size: number): Buffer {
  const src = join(tmp, "in.svg")
  writeFileSync(src, svg)
  return execFileSync(rsvg, ["-w", String(size), "-h", String(size), src])
}

/** ICO with PNG-compressed entries (Windows Vista and later read these). */
function ico(images: readonly { size: number; data: Buffer }[]): Buffer {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(images.length, 4)
  let offset = 6 + 16 * images.length
  const entries = images.map(({ size, data }) => {
    const e = Buffer.alloc(16)
    e.writeUInt8(size >= 256 ? 0 : size, 0)
    e.writeUInt8(size >= 256 ? 0 : size, 1)
    e.writeUInt16LE(1, 4)
    e.writeUInt16LE(32, 6)
    e.writeUInt32LE(data.length, 8)
    e.writeUInt32LE(offset, 12)
    offset += data.length
    return e
  })
  return Buffer.concat([header, ...entries, ...images.map((i) => i.data)])
}

// ---------------------------------------------------------------- write

mkdirSync(brandDir, { recursive: true })
mkdirSync(desktopDir, { recursive: true })

const out = (dir: string, name: string, data: string | Buffer) => {
  writeFileSync(join(dir, name), data)
  console.warn(`wrote ${join(dir, name).slice(repo.length + 1)}`)
}

// "-dark" files are for dark backgrounds, "-light" for light ones.
out(brandDir, "mark-color-dark.svg", markFile(dark, "color"))
out(brandDir, "mark-color-light.svg", markFile(light, "color"))
out(brandDir, "mark-mono-dark.svg", markFile(dark, "mono"))
out(brandDir, "mark-mono-light.svg", markFile(light, "mono"))
out(brandDir, "wordmark-color-dark.svg", wordmarkFile(dark, "color"))
out(brandDir, "wordmark-color-light.svg", wordmarkFile(light, "color"))
out(brandDir, "wordmark-mono-dark.svg", wordmarkFile(dark, "mono"))
out(brandDir, "wordmark-mono-light.svg", wordmarkFile(light, "mono"))
out(brandDir, "favicon.svg", faviconSvg)
out(brandDir, "favicon-32.png", png(tileSvg, 32))
out(brandDir, "apple-touch-icon.png", png(iconSvg("square"), 180))

const appIcon = iconSvg("squircle")
out(desktopDir, "icon.png", png(appIcon, 1024))
out(
  desktopDir,
  "icon.ico",
  ico([16, 24, 32, 48, 64, 128, 256].map((size) => ({ size, data: png(appIcon, size) }))),
)

const iconset = join(tmp, "icon.iconset")
mkdirSync(iconset)
for (const s of [16, 32, 128, 256, 512]) {
  writeFileSync(join(iconset, `icon_${s}x${s}.png`), png(appIcon, s))
  writeFileSync(join(iconset, `icon_${s}x${s}@2x.png`), png(appIcon, s * 2))
}
execFileSync(tool("iconutil"), ["-c", "icns", iconset, "-o", join(desktopDir, "icon.icns")])
console.warn("wrote apps/desktop/build/icon.icns")

rmSync(tmp, { recursive: true, force: true })
