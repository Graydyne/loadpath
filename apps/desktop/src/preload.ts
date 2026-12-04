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
  fullScreen: { get: expose("fullScreenGet"), onChange: expose("fullScreenChanged") },
  agentAccess: {
    get: expose("agentAccessGet"),
    set: expose("agentAccessSet"),
    onChange: expose("agentAccessChanged"),
  },
})
