// How an action names a control. Prefer `role(...)`: it reads the way a screen reader names the
// control, so a restyle does not break it. `text(...)` is for unlabelled text (the run percent);
// `css(...)` is the last resort for controls with no accessible name, and says why in `label`.
// ls-observer.js resolves locators in the page; its role/name rules are the ones documented there.

export type Role =
  | "button"
  | "combobox"
  | "complementary"
  | "dialog"
  | "group"
  | "heading"
  | "link"
  | "listitem"
  | "menu"
  | "menuitem"
  | "navigation"
  | "option"
  | "radio"
  | "radiogroup"
  | "region"
  | "status"
  | "tab"
  | "textbox"
  | "treeitem"

/** Exact (after collapsing whitespace) or a pattern. */
export type Name = string | RegExp

export type Locator =
  | { readonly role: Role; readonly name?: Name; readonly within?: Locator }
  | { readonly text: RegExp; readonly within?: Locator }
  | { readonly css: string; readonly label: string; readonly within?: Locator }

export const role = (r: Role, name?: Name, within?: Locator): Locator => ({
  role: r,
  ...(name === undefined ? {} : { name }),
  ...(within === undefined ? {} : { within }),
})
export const text = (pattern: RegExp, within?: Locator): Locator => ({
  text: pattern,
  ...(within === undefined ? {} : { within }),
})
export const css = (selector: string, label: string, within?: Locator): Locator => ({
  css: selector,
  label,
  ...(within === undefined ? {} : { within }),
})

const showName = (n: Name): string => (typeof n === "string" ? `"${n}"` : String(n))

/** Readable form for reports: `button "OK" in region "Verdict"`. */
export const describe = (loc: Locator): string => {
  const self =
    "role" in loc
      ? `${loc.role}${loc.name === undefined ? "" : ` ${showName(loc.name)}`}`
      : "text" in loc
        ? `text ${String(loc.text)}`
        : loc.label
  return loc.within ? `${self} in ${describe(loc.within)}` : self
}

type WireText = { s: string } | { re: string; flags: string }
export type WireLocator =
  | { role: Role; name?: WireText; within?: WireLocator }
  | { text: WireText; within?: WireLocator }
  | { css: string; within?: WireLocator }

const wireText = (n: Name): WireText =>
  typeof n === "string" ? { s: n } : { re: n.source, flags: n.flags }

/** JSON-safe form for the page (RegExp does not survive JSON). */
export const toWire = (loc: Locator): WireLocator => {
  const within = loc.within ? { within: toWire(loc.within) } : {}
  if ("role" in loc)
    return {
      role: loc.role,
      ...(loc.name === undefined ? {} : { name: wireText(loc.name) }),
      ...within,
    }
  if ("text" in loc) return { text: wireText(loc.text), ...within }
  return { css: loc.css, ...within }
}
