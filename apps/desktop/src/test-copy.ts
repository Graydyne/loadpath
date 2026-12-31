import type * as Electron from "electron"

/*
 * A test copy (`--test-copy=<port>`, launch.ts) beside the person's own Loadpath: nobody may take
 * one for the other. It has no Dock icon, never takes focus and shows no window or dialog; asked to
 * (`,shown`), it opens its window behind the others, named in the system's title bar and in every
 * dialog. Electron's own functions are replaced, once and in a test copy only, so no call to them
 * anywhere can be missed. packaging/src/update-test.ts builds this file into versions from before
 * the switch: it imports only types.
 */

export const TEST_COPY_TITLE = "Loadpath test copy"

type Screen = Pick<typeof Electron, "app" | "BrowserWindow" | "dialog">

/** The options of a dialog call: its last argument, after the window it hangs on, if any. */
const optionsOf = (args: readonly unknown[]) =>
  (args.at(-1) ?? {}) as { readonly message?: string; readonly cancelId?: number }

/** `ask` with its options replaced by `mark` of them. */
const marked =
  <A>(ask: (...args: never[]) => A, mark: (options: ReturnType<typeof optionsOf>) => object) =>
  (...args: readonly unknown[]): A =>
    Reflect.apply(ask, undefined, [
      ...args.slice(0, -1),
      { ...optionsOf(args), ...mark(optionsOf(args)) },
    ])

const nothing = () => undefined

export const keepApart = (
  { app, BrowserWindow, dialog }: Screen,
  { shown }: { readonly shown: boolean },
  log: (line: string) => void,
): void => {
  // macOS only: neither in the Dock nor in the app switcher, and never brought to the front.
  if ("setActivationPolicy" in app) app.setActivationPolicy("accessory")
  const window = BrowserWindow.prototype
  window.focus = nothing
  window.moveTop = nothing
  // A window reopened zoomed or full screen would cover the person's own (window.ts).
  window.maximize = nothing
  window.setFullScreen = nothing
  if (shown)
    window.show = function (this: Electron.BrowserWindow) {
      // Here, not when it is made: its constructor gives it the app's title after that.
      this.setTitle(TEST_COPY_TITLE)
      this.showInactive()
    }
  else for (const name of ["show", "showInactive", "restore"] as const) window[name] = nothing

  app.on("browser-window-created", (_, made) => {
    made.on("page-title-updated", (event) => event.preventDefault())
    // A page nobody sees would stop drawing, and its buttons with it.
    made.webContents.setBackgroundThrottling(false)
  })

  if (shown) {
    const file = () => ({ title: TEST_COPY_TITLE, message: TEST_COPY_TITLE })
    dialog.showMessageBox = marked(dialog.showMessageBox.bind(dialog), ({ message }) => ({
      message: `${TEST_COPY_TITLE}: ${message ?? ""}`,
    }))
    dialog.showOpenDialog = marked(dialog.showOpenDialog.bind(dialog), file)
    dialog.showSaveDialog = marked(dialog.showSaveDialog.bind(dialog), file)
    const box = dialog.showErrorBox.bind(dialog)
    dialog.showErrorBox = (title, content) => box(`${TEST_COPY_TITLE}: ${title}`, content)
    return
  }
  // Nobody can answer: each closes at once, as pressing Escape would, and the log says so.
  dialog.showMessageBox = (...args: readonly unknown[]) => {
    const { message, cancelId } = optionsOf(args)
    log(`test copy: closed a question unanswered: ${message ?? ""}`)
    return Promise.resolve({ response: cancelId ?? 0, checkboxChecked: false })
  }
  dialog.showOpenDialog = () => Promise.resolve({ canceled: true, filePaths: [] })
  dialog.showSaveDialog = () => Promise.resolve({ canceled: true, filePath: "" })
  dialog.showErrorBox = (title, content) => log(`test copy: ${title}: ${content}`)
}
