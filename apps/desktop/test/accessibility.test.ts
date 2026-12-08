import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import {
  PRESSABLE_CONTROLS,
  enablePressableControls,
  keepCoveredWindowLive,
} from "../src/accessibility.ts"

const featuresSet = (os: "darwin" | "win32" | "linux") => {
  const calls: string[][] = []
  enablePressableControls({ setAccessibilitySupportFeatures: (f) => void calls.push(f) }, os)
  return calls
}

// agent-desktop listed "Run study", "Undo" and every other web button with RightClick, ScrollTo
// and SetFocus only: Chromium's basic tree has no Press, so `click` was refused unless it could
// move the person's pointer (--headed).
describe("pressable controls", () => {
  it("asks Chromium for the actions an agent presses, on macOS and Windows", () => {
    expect(featuresSet("darwin")).toEqual([["extendedProperties"]])
    expect(featuresSet("win32")).toEqual([["extendedProperties"]])
    expect(featuresSet("linux")).toEqual([])
  })

  it("does not build the tree before anything asks for it", () => {
    expect(PRESSABLE_CONTROLS).not.toContain("webContents")
    expect(PRESSABLE_CONTROLS).not.toContain("inlineTextBoxes")
  })

  // With the window behind another (the person working elsewhere), macOS reports it hidden and
  // Chromium stops its page: a press was accepted, and the sample opened only some time later or
  // never. An agent drives the app while the person does something else.
  it("keeps a covered window's page running", () => {
    const switches: string[] = []
    keepCoveredWindowLive({ commandLine: { appendSwitch: (s: string) => void switches.push(s) } })
    expect(switches).toEqual(["disable-backgrounding-occluded-windows"])
  })

  it("is turned on by main", () => {
    const main = readFileSync(join(import.meta.dirname, "..", "src", "main.ts"), "utf8")
    expect(main).toMatch(/enablePressableControls\(app, os\.name\)/)
    expect(main).toMatch(/keepCoveredWindowLive\(app\)/)
  })
})
