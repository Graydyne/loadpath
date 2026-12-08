import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import {
  DMG_BACKGROUND,
  DMG_SOURCE,
  DMG_WINDOW,
  dmgBackgroundSvg,
  dmgConfigProblems,
  dmgPalette,
} from "../src/dmg.ts"

// The installer window: electron-builder places the icons where the config says and draws the
// background under them, and checks neither against the other. A moved icon or a stale artwork
// would ship an arrow pointing at nothing.
const desktop = join(import.meta.dirname, "..", "..", "apps", "desktop")
const buildResources = join(desktop, "build")
const config = JSON.parse(readFileSync(join(desktop, "package.json"), "utf8")).build

const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

/** A copy of the build resources with the real backgrounds, to break one thing at a time. */
const resources = () => {
  const dir = mkdtempSync(join(tmpdir(), "loadpath-dmg-"))
  dirs.push(dir)
  for (const f of Object.values(DMG_BACKGROUND)) copyFileSync(join(buildResources, f), join(dir, f))
  return dir
}

describe("the DMG window", () => {
  it("has a config that matches its artwork", () => {
    expect(dmgConfigProblems(config.dmg, buildResources)).toEqual([])
  })

  it("has artwork generated from the current layout, mark and tokens", () => {
    // If this fails, run node packaging/brand/dmg-background.ts and commit what it writes.
    expect(readFileSync(DMG_SOURCE, "utf8")).toBe(dmgBackgroundSvg(dmgPalette()))
  })

  it("names its installers predictably", () => {
    expect(config.mac.artifactName).toBe("${productName}-${version}-${arch}.${ext}")
    expect(config.dmg.title).toBe("${productName}")
  })

  it("refuses an icon moved off the arrow", () => {
    const moved = {
      ...config.dmg,
      contents: [{ ...config.dmg.contents[0], x: 200 }, config.dmg.contents[1]],
    }
    expect(dmgConfigProblems(moved, buildResources)).toEqual([
      `the app icon is at 200,${DMG_WINDOW.app.y}; the artwork puts it at ${DMG_WINDOW.app.x},${DMG_WINDOW.app.y}`,
    ])
  })

  it("refuses an icon whose name falls below what Finder shows", () => {
    const low = {
      ...config.dmg,
      contents: [config.dmg.contents[0], { ...config.dmg.contents[1], y: DMG_WINDOW.height - 70 }],
    }
    const problems = dmgConfigProblems(low, buildResources).join("\n")
    expect(problems).toContain("do not fit in the window's top")
    expect(problems).toContain("not on the light sheet")
  })

  it("refuses a missing Retina background", () => {
    const dir = resources()
    rmSync(join(dir, DMG_BACKGROUND.x2))
    expect(dmgConfigProblems(config.dmg, dir)).toEqual([
      `missing ${join(dir, DMG_BACKGROUND.x2)} (make it with node packaging/brand/dmg-background.ts)`,
    ])
  })

  it("refuses a Retina background that is not twice the 1x one", () => {
    const dir = resources()
    copyFileSync(join(dir, DMG_BACKGROUND.x1), join(dir, DMG_BACKGROUND.x2))
    expect(dmgConfigProblems(config.dmg, dir)).toEqual([
      `${DMG_BACKGROUND.x2} is ${DMG_WINDOW.width}x${DMG_WINDOW.height}, not twice ${DMG_BACKGROUND.x1}`,
    ])
  })

  it("refuses a window size, which electron-builder ignores once there is a background", () => {
    const sized = { ...config.dmg, window: { width: 800, height: 600 } }
    expect(dmgConfigProblems(sized, buildResources).join("\n")).toContain("dmg.window is ignored")
  })

  it("refuses a file that is not a PNG", () => {
    const dir = resources()
    writeFileSync(join(dir, DMG_BACKGROUND.x1), "not a png")
    expect(() => dmgConfigProblems(config.dmg, dir)).toThrow("not a PNG")
  })
})
