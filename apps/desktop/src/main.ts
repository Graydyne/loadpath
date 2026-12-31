import { existsSync, mkdirSync } from "node:fs"
import { writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { basename, join } from "node:path"
import { applicationsOf } from "@loadpath/cli/mcp-clients"
import { loadpathError, personWords, releaseNotesUrl } from "@loadpath/contracts"
import type { Bootstrap } from "@loadpath/contracts/desktop"
import { envFolderLimits, mergeFolderLimits, paperFor, tabTitle } from "@loadpath/server"
import {
  type Host,
  currentOs,
  killLiveChildren,
  nodeLookup,
  resolveTools,
  runHost,
} from "@loadpath/tools"
import { Result } from "effect"
import {
  BrowserWindow,
  Menu,
  app,
  dialog,
  ipcMain,
  nativeTheme,
  screen,
  session,
  shell,
} from "electron"
import { enablePressableControls, keepCoveredWindowLive } from "./accessibility.ts"
import {
  type Connections,
  clientStatuses,
  connectClient,
  disconnectClient,
  repairClients,
} from "./agent-connections.ts"
import { followPaused, pauseAgents } from "./agent-pause.ts"
import { ipcMainSide, push } from "./ipc.ts"
import { type LaunchConfig, agentPortOf, parseLaunch } from "./launch.ts"
import { commandLineTool } from "./command-line-tool.ts"
import { transientLocation } from "./command-link.ts"
import { buildMenu } from "./menu.ts"
import { prefsWritten, projectsFolderOf, readPrefs, writePrefs } from "./prefs.ts"
import { isRendererUrl, serverAllowedOrigins } from "./protocol.ts"
import { electronPrinter } from "./pdf.ts"
import { startCore } from "./server.ts"
import { followSolves, solving } from "./solves.ts"
import { keepApart } from "./test-copy.ts"
import { type UnsavedPrompt, createUnsavedGuard } from "./unsaved.ts"
import { createMainWindow, hardenSessions, registerAppScheme } from "./window.ts"
import { followPlace, placeWindow } from "./window-place.ts"
import { electronUpdater, systemClock } from "./updates/electron.ts"
import { fakeUpdater } from "./updates/fake.ts"
import { checkDialog } from "./updates/check-dialog.ts"
import { githubLatest } from "./updates/latest.ts"
import { holdRestart } from "./updates/restart.ts"
import { keepTabs, reopenTabs } from "./updates/restart-tabs.ts"
import { type Updates, createUpdates, updateSource } from "./updates/updates.ts"
import { overlay, THEME_BACKGROUND } from "./chrome.ts"

const log = (message: string) => process.stdout.write(`[loadpath] ${message}\n`)

const os = currentOs()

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
        detail: personWords(message),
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
  enablePressableControls(app, os.name)
  // A packaged app takes its icon from build/ (electron-builder's buildResources). Run unpackaged,
  // the Dock would show Electron's own icon, so point it at the same file (out/main → build/).
  if (!app.isPackaged && os.name === "darwin")
    app.dock?.setIcon(join(import.meta.dirname, "..", "..", "build", "icon.png"))
  const platform: Bootstrap["platform"] = os.name
  const tools = resolveTools(nodeLookup(config.tools))
  const prefsFile = join(app.getPath("userData"), "preferences.json")
  let prefs = await readPrefs(prefsFile)
  // A newer version is offered in the title bar; it downloads when the person chooses Install and
  // installs on Restart or the next quit (updates/). Restart asks what quitting asks, refuses
  // during a run, and the new version reopens the tabs.
  const restartTabs = join(app.getPath("userData"), "restart-tabs.json")
  const updates: Updates = createUpdates({
    running: app.getVersion(),
    source:
      config.fakeUpdate === null
        ? updateSource(
            {
              platform: os.name,
              isPackaged: app.isPackaged,
              hasFeed: existsSync(join(process.resourcesPath, "app-update.yml")),
            },
            electronUpdater(log),
            githubLatest(fetch),
          )
        : {
            kind: "on",
            connect: fakeUpdater(config.fakeUpdate, app.getVersion(), systemClock, log),
          },
    clock: systemClock,
    log,
    onChange: (view) => {
      for (const w of BrowserWindow.getAllWindows()) push(w.webContents, "updateChanged", view)
    },
    holdRestart: () =>
      holdRestart({
        running: () => {
          const busy = core.workspace.sessions().find(solving)
          return busy === undefined ? null : tabTitle(busy.snapshot())
        },
        unsaved,
      }),
    beforeRestart: async () => {
      savePlace?.()
      await prefsWritten()
      await keepTabs(core.workspace, restartTabs)
    },
    skipped: () => prefs.skippedUpdate,
    skip: (version) => {
      prefs = { ...prefs, skippedUpdate: version }
      void writePrefs(prefsFile, prefs)
    },
  })
  // Every study is a project here, saved after every change; File › Projects Folder moves them.
  const projectsFolder = projectsFolderOf(config, prefs)
  // Before the core, so app.update answers from the first agent connection; it checks nothing
  // until the page has loaded (start below), and restarts only after the window exists.
  const core = await startCore({
    workDir: projectsFolder,
    samplesDir: config.samplesDir,
    connector: config.connector,
    tools,
    allowedOrigins: serverAllowedOrigins(config.renderer),
    agentPort: agentPortOf(config),
    tokenDir: app.getPath("userData"),
    recoveryDir: join(app.getPath("userData"), "recovery"),
    printPdf: electronPrinter,
    paper: paperFor(app.getSystemLocale()),
    standardsFile: prefs.standardsFile,
    agentFolders: mergeFolderLimits(envFolderLimits(), prefs.agentFolders),
    // Finder's Put Back works on what the lobby moves to the Trash.
    trash: async (path) => {
      try {
        await shell.trashItem(path)
        return Result.succeed(undefined)
      } catch (error) {
        return Result.fail(
          loadpathError(
            "WriteFailed",
            `Could not move ${basename(path)} to the Trash: ${personWords(error instanceof Error ? error.message : String(error))}.`,
            "Move it to the Trash in Finder; nothing was deleted.",
          ),
        )
      }
    },
    onAgentServer: (status) => {
      for (const w of BrowserWindow.getAllWindows())
        push(w.webContents, "agentServerChanged", status)
    },
    log,
    app: updates.host,
  })
  log(`core server ${core.server.url} (study folder ${config.workDir})`)
  const reconnectAgents = () => {
    log("reconnecting agents")
    return core.reconnectAgents()
  }

  hardenSessions(session.defaultSession, config.renderer)

  const { handle } = ipcMainSide(ipcMain, (event) =>
    isRendererUrl(config.renderer, event.senderFrame?.url ?? ""),
  )

  /** File › Projects Folder: new projects go there from the next launch, which it offers now. */
  const chooseProjectsFolder = async () => {
    const window = BrowserWindow.getFocusedWindow()
    const options = {
      title: "Choose the projects folder",
      buttonLabel: "Use This Folder",
      defaultPath: projectsFolder,
      properties: ["openDirectory" as const, "createDirectory" as const],
    }
    const chosen =
      window === null
        ? await dialog.showOpenDialog(options)
        : await dialog.showOpenDialog(window, options)
    const folder = chosen.filePaths[0]
    if (chosen.canceled || folder === undefined || folder === projectsFolder) return
    prefs = { ...prefs, projectsFolder: folder }
    await writePrefs(prefsFile, prefs)
    const ask = {
      type: "question" as const,
      message: "Restart Loadpath to use the new projects folder?",
      detail: `Projects are kept in “${basename(folder)}” from the next launch. The ones in “${basename(projectsFolder)}” stay there.`,
      buttons: ["Restart Now", "Later"],
      defaultId: 0,
      cancelId: 1,
    }
    const answer =
      window === null ? await dialog.showMessageBox(ask) : await dialog.showMessageBox(window, ask)
    if (answer.response !== 0) return
    // Quitting asks about anything unsaved first; the relaunch happens only if it quits.
    app.relaunch()
    app.quit()
  }

  const installCommandLineTool = commandLineTool({
    resources: process.resourcesPath,
    platform: os.name,
    packaged: app.isPackaged,
    log,
  })
  // Check for Updates in the menu: in Settings when the window in front shows it (the page says
  // so through updateCheckHere), else as a native alert, which needs no window at all.
  const checksHere = new Set<number>()
  let menuChecking = false
  const checkFromMenu = async () => {
    // The window in front: the focused one, else the app's window while it is on screen.
    const front =
      BrowserWindow.getFocusedWindow() ??
      (window.isDestroyed() || !window.isVisible() ? null : window)
    if (front !== null && checksHere.has(front.webContents.id)) {
      push(front.webContents, "updateCheckRequested", undefined)
      return
    }
    menuChecking = true
    applyMenu()
    const answer = await updates.check().finally(() => {
      menuChecking = false
      applyMenu()
    })
    const shown = checkDialog(answer, updates.view())
    if (shown === null) return
    const options = {
      type: shown.type,
      message: shown.message,
      ...(shown.detail === undefined ? {} : { detail: shown.detail }),
      buttons: [...shown.buttons],
      defaultId: 0,
      cancelId: shown.buttons.length - 1,
      noLink: true,
    }
    const parent = window.isDestroyed() || !window.isVisible() ? null : window
    const { response } =
      parent === null
        ? await dialog.showMessageBox(options)
        : await dialog.showMessageBox(parent, options)
    if (response !== 0 || shown.action === null) return
    switch (shown.action) {
      case "github":
        if (answer.state === "download") void shell.openExternal(releaseNotesUrl(answer.version))
        return
      case "install":
        // The title bar's button shows the download from here.
        if (!window.isDestroyed()) window.show()
        return updates.download()
      case "restart": {
        const restart = await updates.restart()
        if (restart.state === "refused")
          await dialog.showMessageBox({
            type: "info",
            message: "Loadpath did not restart.",
            detail: restart.reason,
            buttons: ["OK"],
          })
        return
      }
    }
  }

  let agentsPaused = false
  const applyMenu = () =>
    Menu.setApplicationMenu(
      buildMenu({
        platform: os.name,
        dev,
        agentsPaused,
        setAgentsPaused: (paused) => void pauseAgents(core.workspace, paused),
        reconnectAgents: () => void reconnectAgents(),
        chooseProjectsFolder: () => void chooseProjectsFolder(),
        installCommandLineTool:
          installCommandLineTool === null ? null : () => void installCommandLineTool(),
        checkForUpdates: { checking: menuChecking, run: () => void checkFromMenu() },
      }),
    )
  followPaused(core.workspace, (paused) => {
    if (paused === agentsPaused) return
    agentsPaused = paused
    log(`agents ${paused ? "paused" : "resumed"}`)
    applyMenu()
  })

  handle("bootstrap", () => ({
    platform,
    server: { url: core.server.url, token: core.token },
    agentServer: core.agentServer(),
  }))
  handle("reconnectAgents", () => reconnectAgents())

  // Connect your agent: the agents' own configs, under $HOME (a scratch one when an agent drives
  // the app). An installed app first repairs Loadpath entries that name a connector that is gone
  // or another copy of it; a run from source never rewrites them to point into a checkout.
  const home = homedir()
  const connections: Connections = {
    machine: {
      home,
      platform: os.name,
      env: process.env,
      applications: applicationsOf(home, os.name),
    },
    launch: config.connectorLaunch,
    transient: app.isPackaged ? transientLocation(process.resourcesPath, process.env) : null,
  }
  let repaired: readonly string[] = []
  if (app.isPackaged) {
    try {
      repaired = repairClients(connections, (line) => log(`agent configs: ${line}`))
    } catch (error) {
      log(`agent configs: ${error instanceof Error ? error.message : String(error)}`)
    }
    for (const line of repaired) log(`agent configs: ${line}`)
  }
  handle("agentClientsGet", () => ({ clients: clientStatuses(connections), repaired }))
  handle("agentClientConnect", (client) => {
    const answer = connectClient(connections, client)
    log(`agent configs: connect ${client}: ${answer.said}`)
    return answer
  })
  handle("agentClientDisconnect", (client) => {
    const answer = disconnectClient(connections, client)
    log(`agent configs: disconnect ${client}: ${answer.said}`)
    return answer
  })
  handle("showInFolder", (path) => shell.showItemInFolder(path))
  handle("standardsChoose", async (_, event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    const options = {
      title: "Choose company standards",
      properties: ["openFile" as const],
      filters: [{ name: "Loadpath standards", extensions: ["json", "jsonc"] }],
      ...(prefs.standardsFile === null ? {} : { defaultPath: prefs.standardsFile }),
    }
    const result =
      window === null
        ? await dialog.showOpenDialog(options)
        : await dialog.showOpenDialog(window, options)
    const chosen = result.canceled ? null : (result.filePaths[0] ?? null)
    if (chosen === null) return null
    prefs = { ...prefs, standardsFile: chosen }
    await writePrefs(prefsFile, prefs)
    return chosen
  })
  handle("standardsOpen", (path) => void shell.openPath(path))
  handle("standardsReveal", (path) => shell.showItemInFolder(path))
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

  applyMenu()

  let closing = false
  /** Saves where the window is now, if that has changed since the last save. */
  let savePlace: (() => void) | null = null
  // It opens where it was last (window-place.ts); the main display comes first.
  const openWindow = () => {
    const main = screen.getPrimaryDisplay()
    const others = screen.getAllDisplays().filter((d) => d.id !== main.id)
    const opened = createMainWindow(
      config,
      prefs.theme,
      placeWindow(prefs.window, [main, ...others]),
    )
    savePlace = followPlace(opened, (place) => {
      prefs = { ...prefs, window: place }
      void writePrefs(prefsFile, prefs)
    })
    return opened
  }
  const window = openWindow()
  nativeTheme.themeSource = prefs.theme

  handle("setTheme", (theme) => {
    nativeTheme.themeSource = theme
    for (const w of BrowserWindow.getAllWindows()) {
      w.setBackgroundColor(THEME_BACKGROUND[theme])
      if (os.windows && config.testCopy === null) w.setTitleBarOverlay(overlay(theme))
    }
    if (prefs.theme !== theme) {
      prefs = { ...prefs, theme }
      void writePrefs(prefsFile, prefs)
    }
  })

  // A solve outlives the window: closing it mid-run hides it, and the Dock reports the result.
  // Both read the sessions main holds (solves.ts), never the renderer: every tab's.
  let failedUnseen = 0
  followSolves(core.workspace, (ok) => {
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
    sessions: () => core.workspace.kept().map((tab) => tab.session),
    workDir: config.workDir,
    prompt: electronPrompt(() => (window.isDestroyed() ? null : window)),
  })
  handle("updateGet", () => updates.view())
  handle("updateRestart", () => updates.restart())
  handle("updateDismiss", () => updates.answered())
  handle("updateDownload", () => updates.download())
  handle("updateSkip", () => updates.skip())
  handle("updateCheck", () => updates.check())
  handle("updateCheckHere", (here, event) => {
    if (here) checksHere.add(event.sender.id)
    else checksHere.delete(event.sender.id)
  })
  window.webContents.once("did-finish-load", () => updates.start())
  void reopenTabs(core.workspace, restartTabs, log)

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
    if (core.workspace.sessions().some(solving)) {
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
        // A failed socket's message has its whole URL, the window's token included.
        log(`renderer ${level}: ${message.replaceAll(core.token, "…")} (${sourceId}:${lineNumber})`)
    })
  }
  if (config.screenshot !== null) screenshotAndQuit(window, config.screenshot)

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) openWindow()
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
    savePlace?.()
    void Promise.all([prefsWritten(), ...core.workspace.sessions().map((s) => s.recovery.flush())])
      .catch(() => undefined)
      .then(() => core.close())
      .catch(() => undefined)
      .then(() => exitApp(0))
  })
}

/** The app ends through will-quit (exitApp), never by main settling. */
const main = (host: Host): Promise<number> => {
  const running = new Promise<number>(() => undefined)
  // Tests and portable runs give the app its own folder; it must exist and be set before ready.
  const userData = process.env["LOADPATH_USER_DATA"]
  if (userData !== undefined && userData !== "") {
    mkdirSync(userData, { recursive: true, mode: 0o700 })
    app.setPath("userData", userData)
  }
  const launch = parseLaunch({
    env: process.env,
    argv: process.argv,
    isPackaged: app.isPackaged,
    appPath: app.getAppPath(),
    resourcesPath: process.resourcesPath,
    documentsPath: app.getPath("documents"),
    platform: os.name,
  })
  if (!launch.ok) {
    console.error(`Loadpath: ${launch.error}`)
    exitApp(2)
    return running
  }
  if (launch.config.testCopy !== null)
    keepApart({ app, BrowserWindow, dialog }, launch.config.testCopy, log)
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
  keepCoveredWindowLive(app)
  registerAppScheme()
  app
    .whenReady()
    .then(() => run(launch.config, host))
    .catch((error: unknown) => {
      console.error("Loadpath failed to start:", error)
      dialog.showErrorBox(
        "Loadpath failed to start",
        `${personWords(error instanceof Error ? error.message : String(error))}\n\nOpen Loadpath again. If it still fails, install it again.`,
      )
      exitApp(1)
    })
  return running
}

runHost(main, { exit: exitApp })
