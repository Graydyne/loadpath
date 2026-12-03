import type { DesktopBridge } from "../client/desktop-bridge"

export interface WindowChrome {
  /** Null in a browser. */
  readonly platform: DesktopBridge["platform"] | null
  readonly fullScreen: boolean
}

/**
 * Space the title bar keeps clear at its left edge, in px, before its own 12px padding: macOS
 * draws the traffic lights at x 14 over a 78px strip (apps/desktop chrome.ts). Full screen hides
 * them, so the gap goes too.
 */
export const titleBarInset = (w: WindowChrome): number =>
  w.platform === "darwin" && !w.fullScreen ? 66 : 0
