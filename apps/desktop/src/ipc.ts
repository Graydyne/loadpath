/** IPC channel names shared by main and preload. */
export const IPC = {
  /** sendSync at preload time → Bootstrap. */
  bootstrap: "loadpath:bootstrap",
  /** invoke → absolute path or null. */
  openStepDialog: "loadpath:open-step-dialog",
  /** invoke → AgentAccess. */
  agentAccessGet: "loadpath:agent-access:get",
  /** invoke(enabled: boolean) → AgentAccess. */
  agentAccessSet: "loadpath:agent-access:set",
  /** invoke(paused: boolean) → AgentAccess. */
  agentAccessSetPaused: "loadpath:agent-access:set-paused",
  /** main → renderer push of AgentAccess. */
  agentAccessChanged: "loadpath:agent-access:changed",
  /** send("dark" | "light"): follow the UI theme (native theme, first paint, caption buttons). */
  setTheme: "loadpath:set-theme",
  /** send(busy: boolean): a solve is running; closing the window hides it instead. */
  setBusy: "loadpath:set-busy",
  /** send(ok: boolean): a run finished; bounce the Dock and count failures when unfocused. */
  runFinished: "loadpath:run-finished",
  /** invoke → boolean: the window is in full screen. */
  fullScreenGet: "loadpath:full-screen:get",
  /** main → renderer push of the full-screen boolean on every change. */
  fullScreenChanged: "loadpath:full-screen:changed",
} as const

/** What the preload needs from main before the page runs. */
export interface Bootstrap {
  readonly platform: "darwin" | "win32" | "linux"
  readonly server: { readonly url: string; readonly token: string }
}

export const isBootstrap = (raw: unknown): raw is Bootstrap => {
  if (typeof raw !== "object" || raw === null) return false
  const r = raw as Record<string, unknown>
  const server = r["server"]
  if (typeof server !== "object" || server === null) return false
  const s = server as Record<string, unknown>
  return (
    (r["platform"] === "darwin" || r["platform"] === "win32" || r["platform"] === "linux") &&
    typeof s["url"] === "string" &&
    /^ws:\/\/127\.0\.0\.1:\d+\/$/.test(s["url"]) &&
    typeof s["token"] === "string" &&
    s["token"] !== ""
  )
}
