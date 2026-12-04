import type { ExecResult } from "../protocol/rpc"
import { getClient, exec, pushToast } from "../state/session-store"
import { useDesktop } from "../state/desktop-store"
import { useUi } from "../state/ui-store"

export const isStepPath = (name: string) => /\.(step|stp)$/i.test(name.trim())

/**
 * Import a part by the path the server should read, and hand back the server's answer for the
 * caller to show (the path dialog shows a refusal under its field; a toast would sit behind it).
 */
export function importPath(path: string): Promise<ExecResult> {
  return exec({ cmd: "geometry.import", path: path.trim() }, { quiet: true })
}

/** Import with no form to show a refusal in: the refusal becomes a toast with the server's fix. */
async function openPath(path: string) {
  const res = await importPath(path)
  if (!res.ok) pushToast({ tone: "error", message: res.error.message, fix: res.error.fix })
}

/**
 * Open a picked or dropped file. The server reads parts from disk, so it needs a path: the
 * desktop app knows the real one; a browser page only knows the name, so it asks for the path
 * (prefilled with the name, which works when the file sits in the server's study folder). The
 * in-browser sample session has no disk and takes the name as is.
 */
export function openFile(file: File) {
  if (!isStepPath(file.name)) {
    pushToast({
      tone: "error",
      message: `${file.name} is not a STEP file.`,
      fix: "Export the part as .step or .stp from your CAD tool.",
    })
    return
  }
  const path = useDesktop.getState().bridge?.pathForFile(file) ?? ""
  if (path !== "" || getClient()?.capabilities.openByName === true) void openPath(path || file.name)
  else useUi.getState().askPartPath(file.name)
}

/** ⌘O: the native dialog in the desktop app, else the browser's file picker. */
export async function chooseFile(picker: () => void) {
  const bridge = useDesktop.getState().bridge
  if (bridge === null) {
    picker()
    return
  }
  const path = await bridge.openStepDialog()
  if (path !== null) await openPath(path)
}
