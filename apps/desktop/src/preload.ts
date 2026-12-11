import { contextBridge, ipcRenderer, webUtils } from "electron"
import { exposer } from "./ipc-renderer.ts"

/*
 * Sandboxed preload: exposes exactly the DesktopBridge contract of
 * apps/web/src/client/desktop-bridge.ts as `window.loadpathDesktop`, which decodes every value.
 * The server token reaches the page only through here.
 */

const expose = exposer(ipcRenderer)

contextBridge.exposeInMainWorld("loadpathDesktop", {
  version: 1,
  bootstrap: expose("bootstrap")(),
  openStepDialog: expose("openStepDialog"),
  pathForFile: (file: File): string => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ""
    }
  },
  setTheme: expose("setTheme"),
  showInFolder: expose("showInFolder"),
  standards: {
    choose: expose("standardsChoose"),
    open: expose("standardsOpen"),
    reveal: expose("standardsReveal"),
  },
  fullScreen: { get: expose("fullScreenGet"), onChange: expose("fullScreenChanged") },
  agents: {
    onChange: expose("agentServerChanged"),
    reconnect: expose("reconnectAgents"),
    clients: expose("agentClientsGet"),
    connect: expose("agentClientConnect"),
    disconnect: expose("agentClientDisconnect"),
  },
  updates: {
    get: expose("updateGet"),
    onChange: expose("updateChanged"),
    restart: expose("updateRestart"),
    dismiss: expose("updateDismiss"),
    download: expose("updateDownload"),
    skip: expose("updateSkip"),
    check: expose("updateCheck"),
    onCheckRequested: expose("updateCheckRequested"),
    checkHere: expose("updateCheckHere"),
  },
})
