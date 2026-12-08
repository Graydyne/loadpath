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

/** Modifiers in the order each platform writes them: ⌃⌥⇧⌘ on a Mac, Ctrl+Alt+Shift elsewhere. */
const ORDER: Record<Platform, readonly string[]> = {
  mac: ["ctrl", "alt", "shift", "mod"],
  other: ["mod", "ctrl", "alt", "shift"],
}
const MAC_GLYPH: Record<string, string> = {
  mod: "⌘",
  shift: "⇧",
  alt: "⌥",
  ctrl: "⌃",
  escape: "Esc",
  delete: "⌫",
  backspace: "⌫",
  enter: "↩",
  tab: "⇥",
}
const OTHER_NAME: Record<string, string> = { mod: "Ctrl", escape: "Esc" }
/** Keys spelled the same on every platform; `arrows`, `leftright` and `updown` stand for sets. */
const KEY_NAME: Record<string, string> = {
  space: "Space",
  arrowleft: "←",
  arrowright: "→",
  arrowup: "↑",
  arrowdown: "↓",
  arrows: "← ↑ → ↓",
  leftright: "← →",
  updown: "↑ ↓",
}

/** True for a modifier ("mod", "shift", "alt", "ctrl"). */
export const isModifier = (part: string): boolean => ORDER.mac.includes(part)

/** One part of a chord as a key cap reads: "mod" is "⌘" on macOS and "Ctrl" elsewhere. */
export function keyLabel(part: string, platform: Platform = PLATFORM): string {
  const named = KEY_NAME[part] ?? (platform === "mac" ? MAC_GLYPH[part] : OTHER_NAME[part])
  if (named !== undefined) return named
  if (platform === "mac" || part.length === 1) return part.toUpperCase()
  return (part[0]?.toUpperCase() ?? "") + part.slice(1)
}

/** A chord's parts, modifiers first in the platform's order: "shift+mod+z" → shift, mod, z on a Mac. */
export function chordParts(s: string, platform: Platform = PLATFORM): string[] {
  const parts = s.split("+")
  const order = ORDER[platform]
  const mods = parts.filter(isModifier).toSorted((a, b) => order.indexOf(a) - order.indexOf(b))
  return [...mods, ...parts.filter((p) => !isModifier(p))]
}

/** "mod+shift+z" → "⇧⌘Z" on macOS, "Ctrl+Shift+Z" elsewhere. */
export function shortcutLabel(s: string, platform: Platform = PLATFORM): string {
  const parts = chordParts(s, platform).map((p) => keyLabel(p, platform))
  return platform === "mac" ? parts.join("") : parts.join("+")
}
