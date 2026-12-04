import { writeFile } from "node:fs/promises"
import { userInfo } from "node:os"
import { join } from "node:path"
import type { Bootstrap } from "@loadpath/contracts/desktop"
import { paperFor } from "@loadpath/server"
import {
  type Host,
  currentOs,
  killLiveChildren,
  nodeLookup,
  resolveTools,
  runHost,
} from "@loadpath/tools"
import { BrowserWindow, Menu, app, dialog, ipcMain, nativeTheme, session } from "electron"
import {
  AGENT_PORT,
  type AgentAccess,
  createAgentAccess,
  followPaused,
  pauseAgents,
} from "./agent-access.ts"
import { ipcMainSide, push } from "./ipc.ts"
import { type LaunchConfig, parseLaunch } from "./launch.ts"
import { buildMenu } from "./menu.ts"
import { readPrefs, writePrefs } from "./prefs.ts"
import { isRendererUrl, serverAllowedOrigins } from "./protocol.ts"
import { electronPrinter } from "./pdf.ts"
import { startCore } from "./server.ts"
import { followSolves, solving } from "./solves.ts"
import { type UnsavedPrompt, createUnsavedGuard } from "./unsaved.ts"
import { createMainWindow, hardenSessions, registerAppScheme } from "./window.ts"
import { overlay, THEME_BACKGROUND } from "./chrome.ts"

const log = (message: string) => process.stdout.write(`[loadpath] ${message}\n`)

const os = currentOs()

const broadcast = (status: AgentAccess) => {
  for (const window of BrowserWindow.getAllWindows()) {
    push(window.webContents, "agentAccessChanged", status)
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

/** The unsaved-changes question as native dialogs: a sheet on the window when there is one. */
const electronPrompt = (parent: () => BrowserWindow | null): UnsavedPrompt => {
  const on = <T>(show: (w: BrowserWindow) => Promise<T>, alone: () => Promise<T>) => {
    const window = parent()
    return window === null || window.isDestroyed() ? alone() : show(window)
  }
  return {
    ask: async (study) => {
      const options = {
        type: "warning" as const,
        message: `Save changes to ${study}?`,
        detail: "Your changes will be lost if you don't save them.",
        buttons: ["Save", "Don't Save", "Cancel"],
        defaultId: 0,
        cancelId: 2,
        noLink: true,
      }
      const { response } = await on(
        (w) => dialog.showMessageBox(w, options),
        () => dialog.showMessageBox(options),
      )
      const choice = response === 0 ? "save" : response === 1 ? "discard" : "cancel"
      log(`unsaved changes to ${study}: ${choice}`)
      return choice
    },
    chooseFile: async (defaultPath) => {
      const options = {
        title: "Save Study",
        defaultPath,
        filters: [{ name: "Loadpath study", extensions: ["json"] }],
      }
      const result = await on(
        (w) => dialog.showSaveDialog(w, options),
        () => dialog.showSaveDialog(options),
      )
      return result.canceled || result.filePath === undefined ? null : result.filePath
    },
    failed: async (message) => {
      const options = {
        type: "error" as const,
        message: "The study was not saved.",
        detail: message,
      }
      await on(
        (w) => dialog.showMessageBox(w, options),
        () => dialog.showMessageBox(options),
      )
    },
  }
}

/** Ends the app; any tool process still alive (none, after core.close) dies with it. */
const exitApp = (code: number) => {
  killLiveChildren()
  app.exit(code)
}

const run = async (config: LaunchConfig, host: Host) => {
  // SIGINT, SIGTERM, SIGHUP quit like ⌘Q, without a question nobody may be there to answer:
  // unsaved changes stay in the recovery copy, and will-quit cancels the run before the app exits.
  let stopping = false
  host.onStop(() => {
    stopping = true
    app.quit()
  })
  const dev = config.renderer.kind === "dev"
  // A packaged app takes its icon from build/ (electron-builder's buildResources). Run unpackaged,
  // the Dock would show Electron's own icon, so point it at the same file (out/main → build/).
  if (!app.isPackaged && os.name === "darwin")
    app.dock?.setIcon(join(import.meta.dirname, "..", "..", "build", "icon.png"))
  const platform: Bootstrap["platform"] = os.name
  const tools = resolveTools(nodeLookup(config.tools))
  const core = await startCore({
    workDir: config.workDir,
    tools,
    allowedOrigins: serverAllowedOrigins(config.renderer),
    tokenDir: app.getPath("userData"),
    recoveryDir: join(app.getPath("userData"), "recovery"),
    printPdf: electronPrinter,
    paper: paperFor(app.getSystemLocale()),
  })
  log(`core server ${core.server.url} (study folder ${config.workDir})`)

  hardenSessions(session.defaultSession, config.renderer)

  const { handle } = ipcMainSide(ipcMain, (event) =>
    isRendererUrl(config.renderer, event.senderFrame?.url ?? ""),
  )

  const prefsFile = join(app.getPath("userData"), "preferences.json")
  let prefs = await readPrefs(prefsFile)

  /** The person at this computer: the author of pauses from the menu. */
  const person = userInfo().username
  let agentsPaused = false
  const applyMenu = () =>
    Menu.setApplicationMenu(
      buildMenu({
        platform: os.name,
        dev,
        agentAccess: prefs.agentAccess,
        agentsPaused,
        setAgentAccess: (enabled) => void setAgentAccess(enabled),
        setAgentsPaused: (paused) => void pauseAgents(core.session, paused, person),
      }),
    )
  followPaused(core.session, (paused) => {
    if (paused === agentsPaused) return
    agentsPaused = paused
    log(`agents ${paused ? "paused" : "resumed"}`)
    applyMenu()
  })
  const agents = createAgentAccess({
    port: AGENT_PORT,
    startServer: core.startAgentServer,
    onChange: (status) => {
      if (status.listening)
        log(`agent listener on 127.0.0.1:${status.port}, ${status.clients} clients`)
      if (status.error !== null) log(`agent listener: ${status.error}`)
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

  handle("bootstrap", () => ({ platform, server: { url: core.server.url, token: core.token } }))
  handle("openStepDialog", async (_, event) => {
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
  handle("agentAccessGet", () => agents.status())
  handle("agentAccessSet", (enabled) => setAgentAccess(enabled))

  applyMenu()
  if (prefs.agentAccess) void agents.setEnabled(true)

  let closing = false
  const window = createMainWindow(config.renderer, prefs.theme)
  nativeTheme.themeSource = prefs.theme

  handle("setTheme", (theme) => {
    nativeTheme.themeSource = theme
    for (const w of BrowserWindow.getAllWindows()) {
      w.setBackgroundColor(THEME_BACKGROUND[theme])
      if (os.windows) w.setTitleBarOverlay(overlay(theme))
    }
    if (prefs.theme !== theme) {
      prefs = { ...prefs, theme }
      void writePrefs(prefsFile, prefs)
    }
  })

  // A solve outlives the window: closing it mid-run hides it, and the Dock reports the result.
  // Both read the session main holds (solves.ts), never the renderer.
  let failedUnseen = 0
  followSolves(core.session, (ok) => {
    if (!window.isDestroyed() && window.isFocused() && window.isVisible()) return
    if (!ok) failedUnseen += 1
    app.dock?.setBadge(failedUnseen > 0 ? String(failedUnseen) : "")
    app.dock?.bounce("informational")
  })
  app.on("browser-window-focus", () => {
    failedUnseen = 0
    app.dock?.setBadge("")
  })
  // Closing the window or quitting with unsaved changes asks Save, Don't Save or Cancel first.
  const unsaved = createUnsavedGuard({
    session: core.session,
    workDir: config.workDir,
    prompt: electronPrompt(() => (window.isDestroyed() ? null : window)),
  })
  // Quitting (⌘Q, the menu) still quits once answered; only closing the window mid-solve hides it.
  let quitting = false
  app.on("before-quit", (event) => {
    if (quitting) return
    if (stopping || !unsaved.needsPrompt()) {
      quitting = true
      return
    }
    event.preventDefault()
    if (!window.isDestroyed() && !window.isVisible()) window.show()
    void unsaved.confirm().then((go) => {
      if (!go) return
      quitting = true
      app.quit()
    })
  })
  // The page's title bar keeps a gap for the traffic lights, which full screen hides.
  handle(
    "fullScreenGet",
    (_, event) => BrowserWindow.fromWebContents(event.sender)?.isFullScreen() ?? false,
  )
  const sendFullScreen = () => push(window.webContents, "fullScreenChanged", window.isFullScreen())
  window.on("enter-full-screen", sendFullScreen)
  window.on("leave-full-screen", sendFullScreen)
  window.on("close", (event) => {
    if (quitting) return
    if (solving(core.session)) {
      event.preventDefault()
      window.hide()
      return
    }
    if (!unsaved.needsPrompt()) return
    event.preventDefault()
    // Answered: needsPrompt is false now (saved, or these changes let go), so this close goes.
    void unsaved.confirm().then((go) => {
      if (go) window.close()
    })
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
    if (os.name !== "darwin" || config.screenshot !== null) app.quit()
  })
  app.on("will-quit", (event) => {
    if (closing) return
    closing = true
    event.preventDefault()
    // Saved changes delete the recovery copy; unanswered ones (a signal) keep it for next launch.
    void core.session.recovery
      .flush()
      .catch(() => undefined)
      .then(() => Promise.allSettled([agents.close(), core.close()]))
      .then(() => exitApp(0))
  })
}

/** The app ends through will-quit (exitApp), never by main settling. */
const main = (host: Host): Promise<number> => {
  const running = new Promise<number>(() => undefined)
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
    exitApp(2)
    return running
  }
  if (!app.requestSingleInstanceLock()) {
    app.quit()
    return running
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
    .then(() => run(launch.config, host))
    .catch((error: unknown) => {
      console.error("Loadpath failed to start:", error)
      dialog.showErrorBox("Loadpath failed to start", String(error))
      exitApp(1)
    })
  return running
}

runHost(main, { exit: exitApp })
