import { Menu, type MenuItemConstructorOptions } from "electron"

export interface MenuOptions {
  readonly platform: NodeJS.Platform
  readonly dev: boolean
  readonly agentAccess: boolean
  readonly agentsPaused: boolean
  readonly setAgentAccess: (enabled: boolean) => void
  readonly setAgentsPaused: (paused: boolean) => void
}

export const buildMenu = (options: MenuOptions): Menu => {
  const mac = options.platform === "darwin"
  const agentItem: MenuItemConstructorOptions = {
    label: "Let AI Agents Connect",
    type: "checkbox",
    checked: options.agentAccess,
    click: (item) => options.setAgentAccess(item.checked),
  }
  const pauseItem: MenuItemConstructorOptions = {
    label: "Pause Agents",
    type: "checkbox",
    checked: options.agentsPaused,
    enabled: options.agentAccess,
    click: (item) => options.setAgentsPaused(item.checked),
  }
  const template: MenuItemConstructorOptions[] = [
    ...(mac
      ? [
          {
            role: "appMenu" as const,
            submenu: [
              { role: "about" as const },
              { type: "separator" as const },
              agentItem,
              pauseItem,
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
        ? [{ role: "close" }]
        : [agentItem, pauseItem, { type: "separator" }, { role: "quit" }],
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
  return Menu.buildFromTemplate(template)
}
