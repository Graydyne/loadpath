import { type IpcRendererEvent, contextBridge, ipcRenderer, webUtils } from "electron"
import { IPC, isBootstrap } from "./ipc.ts"

/*
 * Sandboxed preload: exposes exactly the DesktopBridge contract of
 * apps/web/src/client/desktop-bridge.ts as `window.loadpathDesktop`. The server token reaches the
 * page only through here.
 */

const bootstrap: unknown = ipcRenderer.sendSync(IPC.bootstrap)
if (!isBootstrap(bootstrap)) throw new Error("Loadpath: main sent a malformed bootstrap.")

contextBridge.exposeInMainWorld("loadpathDesktop", {
  version: 1,
  platform: bootstrap.platform,
  server: { url: bootstrap.server.url, token: bootstrap.server.token },
  openStepDialog: (): Promise<string | null> => ipcRenderer.invoke(IPC.openStepDialog),
  pathForFile: (file: File): string => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ""
    }
  },
  setTheme: (theme: "dark" | "light"): void =>
    ipcRenderer.send(IPC.setTheme, theme === "light" ? "light" : "dark"),
  setBusy: (busy: boolean): void => ipcRenderer.send(IPC.setBusy, busy === true),
  runFinished: (ok: boolean): void => ipcRenderer.send(IPC.runFinished, ok === true),
  fullScreen: {
    get: (): Promise<unknown> => ipcRenderer.invoke(IPC.fullScreenGet),
    onChange: (listener: (fullScreen: unknown) => void): (() => void) => {
      const handler = (_event: IpcRendererEvent, fullScreen: unknown) => listener(fullScreen)
      ipcRenderer.on(IPC.fullScreenChanged, handler)
      return () => {
        ipcRenderer.off(IPC.fullScreenChanged, handler)
      }
    },
  },
  agentAccess: {
    get: (): Promise<unknown> => ipcRenderer.invoke(IPC.agentAccessGet),
    set: (enabled: boolean): Promise<unknown> =>
      ipcRenderer.invoke(IPC.agentAccessSet, enabled === true),
    setPaused: (paused: boolean): Promise<unknown> =>
      ipcRenderer.invoke(IPC.agentAccessSetPaused, paused === true),
    onChange: (listener: (status: unknown) => void): (() => void) => {
      const handler = (_event: IpcRendererEvent, status: unknown) => listener(status)
      ipcRenderer.on(IPC.agentAccessChanged, handler)
      return () => {
        ipcRenderer.off(IPC.agentAccessChanged, handler)
      }
    },
  },
})
