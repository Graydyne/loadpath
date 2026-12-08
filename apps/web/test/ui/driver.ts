import { userEvent } from "vitest/browser"
import { HERE } from "../../src/lib/shortcuts"

/*
 * A person's hands, for the interaction tests (Excalidraw's tests/helpers/ui.ts): `keys.press`
 * takes the chord strings lib/shortcuts.ts and the command registry use ("mod+k", "shift+tab",
 * "?"), so a test types exactly what the shortcut sheet tells a person to type.
 */

/** Chord parts as the browser names the keys; `mod` is ⌘ on a Mac and Ctrl elsewhere. */
const KEY: Readonly<Record<string, string>> = {
  mod: HERE.platform === "mac" ? "Meta" : "Control",
  ctrl: "Control",
  shift: "Shift",
  alt: "Alt",
  escape: "Escape",
  enter: "Enter",
  tab: "Tab",
  delete: "Delete",
  backspace: "Backspace",
  space: "Space",
  home: "Home",
  end: "End",
  arrowup: "ArrowUp",
  arrowdown: "ArrowDown",
  arrowleft: "ArrowLeft",
  arrowright: "ArrowRight",
}

/** A chord in user-event's keyboard syntax: modifiers held around the key. */
export function keyboardText(chord: string): string {
  const parts = chord.split("+")
  const key = parts.at(-1) ?? ""
  const mods = parts.slice(0, -1).map((m) => KEY[m] ?? m)
  const name = KEY[key] ?? (/^f\d+$/.test(key) ? key.toUpperCase() : key)
  // One plain character is typed as itself; "{" and "[" open user-event's syntax, so escape them.
  const press = name.length === 1 ? name.replace(/[{[]/, (c) => c + c) : `{${name}}`
  return `${mods.map((m) => `{${m}>}`).join("")}${press}${mods
    .toReversed()
    .map((m) => `{/${m}}`)
    .join("")}`
}

export const keys = {
  /** Press one chord, as lib/shortcuts.ts spells it. */
  press: (chord: string) => userEvent.keyboard(keyboardText(chord)),
  /** Type text into whatever has focus. */
  type: (text: string) => userEvent.keyboard(text.replace(/[{[]/g, (c) => c + c)),
}
