/*
 * Writes the DMG window artwork from its source: the layout and drawing in packaging/src/dmg.ts,
 * the mark in packages/brand, the colour tokens in apps/web/src/styles.css (the dark theme's
 * graphite around the light theme's sheet).
 *
 *   node packaging/brand/dmg-background.ts
 *
 * Outputs (committed):
 *   packaging/brand/dmg-background.svg               the artwork, for review and diffs
 *   apps/desktop/build/background.png, @2x.png       1x and Retina; electron-builder joins them
 *                                                    into one HiDPI TIFF (tiffutil) for the DMG
 *
 * Needs rsvg-convert (`.tools/env/bin`, or PATH). The text is set in the app's Inter, through a
 * fontconfig that knows no other font, so the result does not depend on this machine's fonts.
 */
import { execFileSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import {
  DMG_BACKGROUND,
  DMG_SOURCE,
  DMG_WINDOW,
  dmgBackgroundSvg,
  dmgPalette,
  pngSize,
} from "../src/dmg.ts"

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..")
const buildResources = join(repo, "apps", "desktop", "build")
const inter = join(
  repo,
  "apps",
  "web",
  "node_modules",
  "@fontsource-variable",
  "inter",
  "files",
  "inter-latin-wght-normal.woff2",
)

const svg = dmgBackgroundSvg(dmgPalette())

const rsvg = (() => {
  const local = join(repo, ".tools", "env", "bin", "rsvg-convert")
  if (existsSync(local)) return local
  return execFileSync("which", ["rsvg-convert"], { encoding: "utf8" }).trim()
})()

const tmp = mkdtempSync(join(tmpdir(), "loadpath-dmg-"))
try {
  mkdirSync(join(tmp, "fonts"))
  copyFileSync(inter, join(tmp, "fonts", "inter.woff2"))
  const conf = join(tmp, "fonts.conf")
  writeFileSync(
    conf,
    `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig>` +
      `<dir>${join(tmp, "fonts")}</dir><cachedir>${join(tmp, "cache")}</cachedir></fontconfig>\n`,
  )
  const source = DMG_SOURCE
  writeFileSync(source, svg)
  console.warn("wrote packaging/brand/dmg-background.svg")
  for (const [name, scale] of [
    [DMG_BACKGROUND.x1, 1],
    [DMG_BACKGROUND.x2, 2],
  ] as const) {
    const out = join(buildResources, name)
    const png = execFileSync(
      rsvg,
      ["-w", String(DMG_WINDOW.width * scale), "-h", String(DMG_WINDOW.height * scale), source],
      { env: { ...process.env, FONTCONFIG_FILE: conf }, maxBuffer: 64 << 20 },
    )
    const size = pngSize(png)
    if (size.width !== DMG_WINDOW.width * scale)
      throw new Error(`rsvg-convert made ${name} ${size.width} wide`)
    writeFileSync(out, png)
    console.warn(`wrote apps/desktop/build/${name}`)
  }
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
