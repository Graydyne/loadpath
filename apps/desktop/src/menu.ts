import { Menu, type MenuItemConstructorOptions } from "electron"

export interface MenuOptions {
  readonly platform: NodeJS.Platform
  readonly dev: boolean
  readonly agentsPaused: boolean
  readonly setAgentsPaused: (paused: boolean) => void
  /** Write the agent token file again and restart the agent server on its port. */
  readonly reconnectAgents: () => void
  /** File › Projects Folder: where projects are kept from the next launch. */
  readonly chooseProjectsFolder: () => void
  /**
   * Install Command Line Tool: a `loadpath` link on PATH (command-link.ts). Null where the app
   * ships no launcher (run from source, or on Windows). Not offered to agents: it writes outside
   * the app, in the person's PATH, and an agent needs the command before it can connect at all.
   */
  readonly installCommandLineTool: (() => void) | null
  /** Check for Updates: `checking` while the one it started runs, so a second press waits for it. */
  readonly checkForUpdates: { readonly checking: boolean; readonly run: () => void }
}

export const buildMenu = (options: MenuOptions): Menu =>
  Menu.buildFromTemplate(menuTemplate(options))

export const menuTemplate = (options: MenuOptions): MenuItemConstructorOptions[] => {
  const mac = options.platform === "darwin"
  const { checking, run } = options.checkForUpdates
  const updateItem: MenuItemConstructorOptions = {
    id: "check-for-updates",
    label: checking ? "Checking for Updates…" : "Check for Updates…",
    enabled: !checking,
    click: () => run(),
  }
  const pauseItem: MenuItemConstructorOptions = {
    label: "Pause Agents",
    type: "checkbox",
    checked: options.agentsPaused,
    click: (item) => options.setAgentsPaused(item.checked),
  }
  const reconnectItem: MenuItemConstructorOptions = {
    label: "Reconnect Agents",
    click: () => options.reconnectAgents(),
  }
  const projectsItem: MenuItemConstructorOptions = {
    label: "Projects Folder…",
    click: () => options.chooseProjectsFolder(),
  }
  const install = options.installCommandLineTool
  const commandLineItems: MenuItemConstructorOptions[] =
    install === null
      ? []
      : [{ type: "separator" }, { label: "Install Command Line Tool…", click: () => install() }]
  return [
    ...(mac
      ? [
          {
            role: "appMenu" as const,
            submenu: [
              { role: "about" as const },
              updateItem,
              { type: "separator" as const },
              pauseItem,
              reconnectItem,
              ...commandLineItems,
              { type: "separator" as const },
              { role: "hide" as const },
              { role: "hideOthers" as const },
              { role: "unhide" as const },
              { type: "separator" as const },
              { role: "quit" as const },
            ],
          },
        ]
      : []),
    {
      label: "File",
      submenu: mac
        ? // ⌘W closes the study tab (the page's command), as in VS Code; ⇧⌘W the window.
          [
            projectsItem,
            { type: "separator" },
            { role: "close", label: "Close Window", accelerator: "CmdOrCtrl+Shift+W" },
          ]
        : [
            projectsItem,
            { type: "separator" },
            pauseItem,
            reconnectItem,
            ...commandLineItems,
            { type: "separator" },
            updateItem,
            { type: "separator" },
            { role: "quit" },
          ],
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        ...(options.dev ? [{ role: "reload" as const }, { role: "toggleDevTools" as const }] : []),
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    { role: "windowMenu" },
  ]
}
