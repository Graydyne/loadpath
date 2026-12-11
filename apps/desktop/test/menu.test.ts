import type { MenuItemConstructorOptions } from "electron"
import { describe, expect, it, vi } from "vitest"

vi.mock("electron", () => ({ Menu: { buildFromTemplate: (t: unknown) => t } }))

const { menuTemplate } = await import("../src/menu.ts")

const options = (platform: NodeJS.Platform, checking = false) => ({
  platform,
  dev: false,
  agentsPaused: false,
  setAgentsPaused: () => undefined,
  reconnectAgents: () => undefined,
  chooseProjectsFolder: () => undefined,
  installCommandLineTool: null,
  checkForUpdates: { checking, run: () => undefined },
})

const items = (menu: MenuItemConstructorOptions): MenuItemConstructorOptions[] =>
  Array.isArray(menu.submenu) ? menu.submenu : []

const appMenu = (checking = false): MenuItemConstructorOptions[] => {
  const [first] = menuTemplate(options("darwin", checking))
  if (first === undefined) throw new Error("no app menu")
  return items(first)
}

describe("Check for Updates in the menu", () => {
  it("sits under About Loadpath in the macOS app menu", () => {
    const rows = appMenu()
    expect(rows[0]?.role).toBe("about")
    expect(rows[1]).toMatchObject({ label: "Check for Updates…", enabled: true })
  })

  it("is in the File menu on Windows and Linux", () => {
    for (const platform of ["win32", "linux"] as const) {
      const file = menuTemplate(options(platform)).find((m) => m.label === "File")
      expect(file && items(file).some((r) => r.label === "Check for Updates…")).toBe(true)
    }
  })

  it("waits, disabled, while its check runs", () => {
    expect(appMenu(true)[1]).toMatchObject({ label: "Checking for Updates…", enabled: false })
  })
})
