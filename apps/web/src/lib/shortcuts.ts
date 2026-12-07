const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform)

export type Platform = "mac" | "other"
export const PLATFORM: Platform = MAC ? "mac" : "other"

/** Where the app runs: a browser tab, or the desktop app (which owns every key). */
export type Host = "browser" | "desktop"
export const HOST: Host =
  typeof window !== "undefined" && window.loadpathDesktop !== undefined ? "desktop" : "browser"

export interface Where {
  readonly platform: Platform
  readonly host: Host
}
export const HERE: Where = { platform: PLATFORM, host: HOST }

/** Every place a command can run, for tests that check the whole table. */
export const EVERYWHERE: readonly Where[] = (["mac", "other"] as const).flatMap((platform) =>
  (["browser", "desktop"] as const).map((host) => ({ platform, host })),
)

/**
 * A command's key chords ("mod+shift+z"): the first that applies is the one menus show. `all`
 * applies everywhere; `mac` and `other` on that platform only; `desktop` only in the desktop app,
 * for chords a browser keeps for itself (Ctrl+1 to Ctrl+8 switch tabs in Chrome).
 */
export interface Chords {
  readonly all?: readonly string[]
  readonly mac?: readonly string[]
  readonly other?: readonly string[]
  readonly desktop?: readonly string[]
}

/** A command's chords where it runs, in the order menus prefer them. */
export function chordsOn(shortcut: string | Chords | undefined, where: Where = HERE): string[] {
  if (shortcut === undefined) return []
  if (typeof shortcut === "string") return [shortcut]
  return [
    ...(shortcut[where.platform] ?? []),
    ...(shortcut.all ?? []),
    ...(where.host === "desktop" ? (shortcut.desktop ?? []) : []),
  ]
}

/**
 * The key a keyboard event names, as chords spell it: the physical letter or digit (Option and
 * Shift change `key` on a Mac: ⌥Z types "Ω"), else the key's name in lower case.
 */
export function chordKey(e: { readonly key: string; readonly code: string }): string {
  if (/^Key[A-Z]$/.test(e.code)) return e.code.slice(3).toLowerCase()
  if (/^Digit\d$/.test(e.code)) return e.code.slice(5)
  return e.key === " " ? "space" : e.key.toLowerCase()
}

const ORDER = ["ctrl", "alt", "shift", "mod"]
const MAC_GLYPH: Record<string, string> = {
  mod: "⌘",
  shift: "⇧",
  alt: "⌥",
  ctrl: "⌃",
  escape: "Esc",
  delete: "⌫",
  space: "Space",
}

/** "mod+shift+z" → "⇧⌘Z" on macOS, "Ctrl+Shift+Z" elsewhere. */
export function shortcutLabel(s: string): string {
  const parts = s.split("+")
  if (MAC) {
    const mods = parts
      .filter((p) => ORDER.includes(p))
      .toSorted((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b))
    const key = parts.find((p) => !ORDER.includes(p)) ?? ""
    return mods.map((m) => MAC_GLYPH[m]).join("") + (MAC_GLYPH[key] ?? key.toUpperCase())
  }
  return parts
    .map((p) => (p === "mod" ? "Ctrl" : (p[0]?.toUpperCase() ?? "") + p.slice(1)))
    .join("+")
}
