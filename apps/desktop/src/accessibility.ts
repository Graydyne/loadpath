import type { App } from "electron"
import type { OsName } from "@loadpath/tools"

/*
 * Anything a person can click, an agent can press. When an agent tool (agent-desktop, through
 * AXManualAccessibility) asks for the window's accessibility tree, Chromium builds only the basic
 * one (`nativeAPIs`, `webContents`): its buttons offer no Press action, so a click has to move the
 * person's real pointer. `extendedProperties` adds the actions. On its own it builds nothing: the
 * tree still waits for an assistive app or an agent to ask, so the app costs nothing until then
 * (Electron advises against building the tree by default).
 */
export const PRESSABLE_CONTROLS = ["extendedProperties"] as const

/** Electron has the call on macOS and Windows; Linux's AT-SPI bridge sets its own mode. */
export const enablePressableControls = (
  app: Pick<App, "setAccessibilitySupportFeatures">,
  os: OsName,
): void => {
  if (os !== "linux") app.setAccessibilitySupportFeatures([...PRESSABLE_CONTROLS])
}

/**
 * macOS reports a window behind another as hidden, and Chromium then stops its page: an agent's
 * press waits until the person brings the window forward. Keep a covered window running; a
 * minimized or closed one still stops, and the viewport draws only on demand. Before ready.
 */
export const keepCoveredWindowLive = (app: {
  readonly commandLine: Pick<App["commandLine"], "appendSwitch">
}): void => app.commandLine.appendSwitch("disable-backgrounding-occluded-windows")
