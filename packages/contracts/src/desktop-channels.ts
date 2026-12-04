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
  agentAccessGet: { channel: "loadpath:agent-access:get", kind: "invoke" },
  agentAccessSet: { channel: "loadpath:agent-access:set", kind: "invoke" },
  agentAccessChanged: { channel: "loadpath:agent-access:changed", kind: "push" },
  setTheme: { channel: "loadpath:set-theme", kind: "send" },
  fullScreenGet: { channel: "loadpath:full-screen:get", kind: "invoke" },
  fullScreenChanged: { channel: "loadpath:full-screen:changed", kind: "push" },
} as const satisfies Record<
  string,
  { readonly channel: string; readonly kind: "sync" | "invoke" | "send" | "push" }
>
