import { writeFile } from "node:fs/promises"
import { join } from "node:path"
import {
  BrowserWindow,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  Menu,
  app,
  dialog,
  ipcMain,
  nativeTheme,
  session,
} from "electron"
import { AGENT_PORT, type AgentAccess, createAgentAccess } from "./agent-access.ts"
import { type Bootstrap, IPC } from "./ipc.ts"
import { type LaunchConfig, parseLaunch } from "./launch.ts"
import { buildMenu } from "./menu.ts"
import { readPrefs, writePrefs } from "./prefs.ts"
import { isRendererUrl, serverAllowedOrigins } from "./protocol.ts"
import { startCore } from "./server.ts"
import { isExecutable, resolveToolPaths } from "./tools.ts"
import { createMainWindow, hardenSessions, registerAppScheme } from "./window.ts"
import { overlay, THEME_BACKGROUND } from "./chrome.ts"

const log = (message: string) => process.stdout.write(`[loadpath] ${message}\n`)

const platformOf = (platform: NodeJS.Platform): Bootstrap["platform"] => {
  if (platform === "darwin" || platform === "win32" || platform === "linux") return platform
  throw new Error(`Loadpath does not support the ${platform} platform.`)
}

const broadcast = (status: AgentAccess) => {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(IPC.agentAccessChanged, status)
  }
}

/** Smoke test: report the bridge, capture the page, quit. */
const screenshotAndQuit = (window: BrowserWindow, file: string) => {
  window.webContents.once("did-finish-load", () => {
    setTimeout(() => {
      void (async () => {
        const bridge: unknown = await window.webContents.executeJavaScript(
          "typeof window.loadpathDesktop",
        )
        log(`typeof window.loadpathDesktop = ${String(bridge)}`)
        const image = await window.webContents.capturePage()
        await writeFile(file, image.toPNG())
        log(`screenshot written to ${file}`)
        app.quit()
      })()
    }, 4000)
  })
}

const run = async (config: LaunchConfig) => {
  const dev = config.renderer.kind === "dev"
  // A packaged app takes its icon from build/ (electron-builder's buildResources). Run unpackaged,
  // the Dock would show Electron's own icon, so point it at the same file (out/main → build/).
  if (!app.isPackaged && process.platform === "darwin")
    app.dock?.setIcon(join(import.meta.dirname, "..", "..", "build", "icon.png"))
  const platform = platformOf(process.platform)
  const tools = resolveToolPaths({ env: process.env, binDir: config.toolBinDir, isExecutable })
  const core = await startCore({
    workDir: config.workDir,
    tools,
    allowedOrigins: serverAllowedOrigins(config.renderer),
  })
  log(`core server ${core.server.url} (study folder ${config.workDir})`)

  hardenSessions(session.defaultSession, config.renderer)

  const fromRenderer = (event: IpcMainEvent | IpcMainInvokeEvent): boolean =>
    isRendererUrl(config.renderer, event.senderFrame?.url ?? "")

  const prefsFile = join(app.getPath("userData"), "preferences.json")
  let prefs = await readPrefs(prefsFile)

  /** Paused is not persisted: every launch starts with agents running. */
  let menuPaused = false
  const applyMenu = () =>
    Menu.setApplicationMenu(
      buildMenu({
        platform: process.platform,
        dev,
        agentAccess: prefs.agentAccess,
        agentsPaused: menuPaused,
        setAgentAccess: (enabled) => void setAgentAccess(enabled),
        setAgentsPaused: (paused) => agents.setPaused(paused),
      }),
    )
  const agents = createAgentAccess({
    port: AGENT_PORT,
    startBackend: core.startAgentServer,
    onChange: (status) => {
      if (status.listening)
        log(`agent listener on 127.0.0.1:${status.port}, ${status.clients} clients`)
      if (status.error !== null) log(`agent listener: ${status.error}`)
      if (status.paused !== menuPaused) {
        menuPaused = status.paused
        log(`agents ${status.paused ? "paused" : "resumed"}`)
        applyMenu()
      }
      broadcast(status)
    },
  })
  const setAgentAccess = async (enabled: boolean): Promise<AgentAccess> => {
    if (prefs.agentAccess !== enabled) {
      prefs = { ...prefs, agentAccess: enabled }
      await writePrefs(prefsFile, prefs)
      applyMenu()
    }
    return agents.setEnabled(enabled)
  }

  ipcMain.on(IPC.bootstrap, (event) => {
    const reply: Bootstrap | null = fromRenderer(event)
      ? { platform, server: { url: core.server.url, token: core.token } }
      : null
    event.returnValue = reply
  })
  ipcMain.handle(IPC.openStepDialog, async (event) => {
    if (!fromRenderer(event)) return null
    const window = BrowserWindow.fromWebContents(event.sender)
    const options = {
      title: "Open STEP file",
      properties: ["openFile" as const],
      filters: [{ name: "STEP", extensions: ["step", "stp", "STEP", "STP"] }],
    }
    const result =
      window === null
        ? await dialog.showOpenDialog(options)
        : await dialog.showOpenDialog(window, options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })
  ipcMain.handle(IPC.agentAccessGet, (event) => (fromRenderer(event) ? agents.status() : null))
  ipcMain.handle(IPC.agentAccessSet, (event, enabled: unknown) =>
    fromRenderer(event) && typeof enabled === "boolean" ? setAgentAccess(enabled) : null,
  )
  ipcMain.handle(IPC.agentAccessSetPaused, (event, paused: unknown) =>
    fromRenderer(event) && typeof paused === "boolean" ? agents.setPaused(paused) : null,
  )

  applyMenu()
  if (prefs.agentAccess) void agents.setEnabled(true)

  let closing = false
  const window = createMainWindow(config.renderer, prefs.theme)
  nativeTheme.themeSource = prefs.theme

  ipcMain.on(IPC.setTheme, (event, raw: unknown) => {
    if (!fromRenderer(event) || (raw !== "dark" && raw !== "light")) return
    nativeTheme.themeSource = raw
    for (const w of BrowserWindow.getAllWindows()) {
      w.setBackgroundColor(THEME_BACKGROUND[raw])
      if (process.platform === "win32") w.setTitleBarOverlay(overlay(raw))
    }
    if (prefs.theme !== raw) {
      prefs = { ...prefs, theme: raw }
      void writePrefs(prefsFile, prefs)
    }
  })

  // A solve outlives the window: closing it mid-run hides it, and the Dock reports the result.
  let busy = false
  let failedUnseen = 0
  ipcMain.on(IPC.setBusy, (event, raw: unknown) => {
    if (fromRenderer(event) && typeof raw === "boolean") busy = raw
  })
  ipcMain.on(IPC.runFinished, (event, ok: unknown) => {
    if (!fromRenderer(event) || typeof ok !== "boolean") return
    const w = BrowserWindow.fromWebContents(event.sender)
    if (w?.isFocused() && w.isVisible()) return
    if (!ok) failedUnseen += 1
    app.dock?.setBadge(failedUnseen > 0 ? String(failedUnseen) : "")
    app.dock?.bounce("informational")
  })
  app.on("browser-window-focus", () => {
    failedUnseen = 0
    app.dock?.setBadge("")
  })
  // Quitting (⌘Q, the menu) still quits; only closing the window mid-solve hides it.
  let quitting = false
  app.on("before-quit", () => {
    quitting = true
  })
  // The page's title bar keeps a gap for the traffic lights, which full screen hides.
  ipcMain.handle(IPC.fullScreenGet, (event) =>
    fromRenderer(event)
      ? (BrowserWindow.fromWebContents(event.sender)?.isFullScreen() ?? false)
      : null,
  )
  const sendFullScreen = () => window.webContents.send(IPC.fullScreenChanged, window.isFullScreen())
  window.on("enter-full-screen", sendFullScreen)
  window.on("leave-full-screen", sendFullScreen)
  window.on("close", (event) => {
    if (!busy || quitting) return
    event.preventDefault()
    window.hide()
  })
  if (dev || config.screenshot !== null) {
    window.webContents.on("console-message", ({ level, message, sourceId, lineNumber }) => {
      if (level === "warning" || level === "error")
        log(`renderer ${level}: ${message} (${sourceId}:${lineNumber})`)
    })
  }
  if (config.screenshot !== null) screenshotAndQuit(window, config.screenshot)

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow(config.renderer, prefs.theme)
    else if (!window.isDestroyed() && !window.isVisible()) window.show()
  })
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin" || config.screenshot !== null) app.quit()
  })
  app.on("will-quit", (event) => {
    if (closing) return
    closing = true
    event.preventDefault()
    void Promise.allSettled([agents.close(), core.close()]).then(() => app.exit(0))
  })
}

const main = () => {
  const launch = parseLaunch({
    env: process.env,
    argv: process.argv,
    isPackaged: app.isPackaged,
    appPath: app.getAppPath(),
    resourcesPath: process.resourcesPath,
    documentsPath: app.getPath("documents"),
  })
  if (!launch.ok) {
    console.error(`Loadpath: ${launch.error}`)
    app.exit(2)
    return
  }
  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return
  }
  app.on("second-instance", () => {
    const [window] = BrowserWindow.getAllWindows()
    if (window === undefined) return
    if (window.isMinimized()) window.restore()
    window.focus()
  })
  app.enableSandbox()
  registerAppScheme()
  app
    .whenReady()
    .then(() => run(launch.config))
    .catch((error: unknown) => {
      console.error("Loadpath failed to start:", error)
      dialog.showErrorBox("Loadpath failed to start", String(error))
      app.exit(1)
    })
}

main()
