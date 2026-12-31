import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { TEST_COPY_TITLE, keepApart } from "../src/test-copy.ts"

type Screen = Parameters<typeof keepApart>[0]
type Reveal =
  "show" | "showInactive" | "focus" | "moveTop" | "restore" | "maximize" | "setFullScreen"
const REVEALS: readonly Reveal[] = [
  "show",
  "showInactive",
  "focus",
  "moveTop",
  "restore",
  "maximize",
  "setFullScreen",
]

// A person once took a test copy's window for their own app. It is off the screen, or says what it
// is; an ordinary launch is never touched.

const electron = () => {
  const calls: string[] = []
  const note = (what: string) => () => void calls.push(what)
  class BrowserWindow {
    title = "Loadpath"
    webContents = { setBackgroundThrottling: (on: boolean) => note(`throttling ${on}`)() }
    listeners = new Map<string, (event: { preventDefault: () => void }) => void>()
    setTitle(title: string) {
      this.title = title
    }
    on(name: string, listener: (event: { preventDefault: () => void }) => void) {
      this.listeners.set(name, listener)
    }
  }
  for (const name of REVEALS)
    Object.defineProperty(BrowserWindow.prototype, name, {
      value: note(name),
      writable: true,
      configurable: true,
    })
  let created: ((event: unknown, window: BrowserWindow) => void) | null = null
  const dialog = {
    showMessageBox: (...args: unknown[]) => {
      calls.push(`box ${JSON.stringify(args.at(-1))}`)
      return Promise.resolve({ response: 0, checkboxChecked: false })
    },
    showOpenDialog: (...args: unknown[]) => {
      calls.push(`open ${JSON.stringify(args.at(-1))}`)
      return Promise.resolve({ canceled: false, filePaths: ["/x"] })
    },
    showSaveDialog: () => Promise.resolve({ canceled: false, filePath: "/x" }),
    showErrorBox: (title: string) => note(`error ${title}`)(),
  }
  const app = {
    setActivationPolicy: (policy: string) => note(policy)(),
    on: (_: "browser-window-created", listener: NonNullable<typeof created>) =>
      (created = listener),
  }
  const fake = { app, BrowserWindow, dialog }
  return {
    calls,
    dialog,
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the part of Electron it uses
    screen: fake as unknown as Screen,
    open: () => {
      const window = new BrowserWindow()
      created?.({}, window)
      // Electron applies the constructor's title after it has told of the window.
      window.title = "Loadpath"
      return { window, reveal: (name: Reveal) => void Reflect.get(window, name).call(window) }
    },
  }
}

describe("a test copy", () => {
  it("puts nothing on the screen, takes no focus and has no Dock icon", async () => {
    const { calls, dialog, screen, open } = electron()
    const log: string[] = []
    keepApart(screen, { shown: false }, (line) => log.push(line))
    const { window, reveal } = open()
    for (const name of REVEALS) reveal(name)
    dialog.showErrorBox("Loadpath failed to start")
    // A question nobody can see is answered as closing it would: never by its first button.
    const box = { message: "Save changes?", buttons: ["Save", "Cancel"], cancelId: 1 }
    expect(await dialog.showMessageBox(window, box)).toMatchObject({ response: 1 })
    expect(await dialog.showOpenDialog({})).toMatchObject({ canceled: true })
    expect(await dialog.showSaveDialog()).toMatchObject({ canceled: true })
    expect(calls).toEqual(["accessory", "throttling false"])
    expect(log.join("\n")).toContain("Save changes?")
  })

  it("asked for a window, opens it behind, named in its title bar and every dialog", async () => {
    const { calls, dialog, screen, open } = electron()
    keepApart(screen, { shown: true }, () => undefined)
    const { window, reveal } = open()
    reveal("show")
    reveal("focus")
    // Never over the person's own windows, whatever place it reopens in.
    reveal("maximize")
    reveal("setFullScreen")
    expect(window.title).toBe(TEST_COPY_TITLE)
    let kept = false
    window.listeners.get("page-title-updated")?.({ preventDefault: () => (kept = true) })
    expect(kept).toBe(true)
    await dialog.showMessageBox(window, { message: "Save changes?" })
    await dialog.showOpenDialog({ title: "Open STEP file" })
    expect(calls).toEqual([
      "accessory",
      "throttling false",
      "showInactive",
      `box ${JSON.stringify({ message: `${TEST_COPY_TITLE}: Save changes?` })}`,
      `open ${JSON.stringify({ title: TEST_COPY_TITLE, message: TEST_COPY_TITLE })}`,
    ])
  })

  it("is the only launch kept apart: main does it for --test-copy alone", () => {
    const main = readFileSync(join(import.meta.dirname, "../src/main.ts"), "utf8")
    expect(main.match(/keepApart\(/g)).toHaveLength(1)
    expect(main).toMatch(
      /if \(launch\.config\.testCopy !== null\)\s+keepApart\(\{ app, BrowserWindow, dialog \}, launch\.config\.testCopy, log\)/,
    )
  })
})
