/**
 * The desktop IPC channel names and kinds, without schemas, so the sandboxed preload can import
 * them without bundling effect. `DESKTOP_IPC` (./desktop.ts) adds each entry's schemas.
 *
 * kinds: `sync` sendSync before the page runs; `invoke` request → reply (null when refused);
 * `send` fire and forget; `push` main → renderer.
 */
export const DESKTOP_CHANNELS = {
  bootstrap: { channel: "loadpath:bootstrap", kind: "sync" },
  openStepDialog: { channel: "loadpath:open-step-dialog", kind: "invoke" },
  setTheme: { channel: "loadpath:set-theme", kind: "send" },
  fullScreenGet: { channel: "loadpath:full-screen:get", kind: "invoke" },
  fullScreenChanged: { channel: "loadpath:full-screen:changed", kind: "push" },
  agentServerChanged: { channel: "loadpath:agent-server:changed", kind: "push" },
  reconnectAgents: { channel: "loadpath:agent-server:reconnect", kind: "invoke" },
  agentClientsGet: { channel: "loadpath:agent-clients:get", kind: "invoke" },
  agentClientConnect: { channel: "loadpath:agent-clients:connect", kind: "invoke" },
  agentClientDisconnect: { channel: "loadpath:agent-clients:disconnect", kind: "invoke" },
  updateGet: { channel: "loadpath:update:get", kind: "invoke" },
  updateChanged: { channel: "loadpath:update:changed", kind: "push" },
  updateRestart: { channel: "loadpath:update:restart", kind: "invoke" },
  updateDismiss: { channel: "loadpath:update:dismiss", kind: "send" },
  updateDownload: { channel: "loadpath:update:download", kind: "send" },
  updateSkip: { channel: "loadpath:update:skip", kind: "send" },
  updateCheck: { channel: "loadpath:update:check", kind: "invoke" },
  updateCheckRequested: { channel: "loadpath:update:check-requested", kind: "push" },
  updateCheckHere: { channel: "loadpath:update:check-here", kind: "send" },
  showInFolder: { channel: "loadpath:show-in-folder", kind: "send" },
  standardsChoose: { channel: "loadpath:standards:choose", kind: "invoke" },
  standardsOpen: { channel: "loadpath:standards:open", kind: "send" },
  standardsReveal: { channel: "loadpath:standards:reveal", kind: "send" },
} as const satisfies Record<
  string,
  { readonly channel: string; readonly kind: "sync" | "invoke" | "send" | "push" }
>
