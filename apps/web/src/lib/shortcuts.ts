const MAC = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform)
const ORDER = ["ctrl", "alt", "shift", "mod"]
const MAC_GLYPH: Record<string, string> = {
  mod: "⌘",
  shift: "⇧",
  alt: "⌥",
  ctrl: "⌃",
  escape: "Esc",
  delete: "⌫",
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
