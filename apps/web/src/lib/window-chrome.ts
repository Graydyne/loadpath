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

/**
 * How the bar gives way in a narrow window (its `@container/title`), so its controls never run
 * over each other: first Search, Watch an agent and the update keep only their icons and the
 * logo its mark (the tabs need the room), then the breadcrumb its file name, then the breadcrumb goes (the study tree names
 * both). Literal classes, so Tailwind finds them; `test/ui/narrow-window.test.tsx` holds the
 * bar together.
 */
export const NARROW = {
  label: "@max-[48rem]/title:sr-only",
  kbd: "@max-[48rem]/title:hidden",
  iconOnly: "@max-[48rem]/title:pr-1.5",
  logoWord: "@max-[48rem]/title:sr-only",
  study: "@max-[40rem]/title:hidden",
  breadcrumb: "@max-[30rem]/title:hidden",
} as const
