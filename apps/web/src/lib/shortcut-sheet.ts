import { chordsOf, COMMAND_SPECS } from "./commands"
import { GESTURE_SECTIONS, GESTURES, mouseGestures, type Way } from "./gestures"
import { NAV_PRESETS, VIEW_KEYS, type NavPresetId } from "./navigation"
import { paletteGroup } from "./palette-search"
import { chordParts, keyLabel, type Platform, type Where } from "./shortcuts"

/*
 * The keyboard shortcuts sheet (`?`): every command with a chord, from the registry, then the view
 * keys and the gestures (lib/gestures.ts). Searching matches a row's name or its keys, typed as
 * the sheet shows them ("⌘ z") or as chords spell them ("mod z", "ctrl z").
 */

export interface SheetRow {
  readonly label: string
  /** Alternatives, said "or" between them. */
  readonly ways: readonly Way[]
  /** The command this row runs, when it is one. */
  readonly command?: string
}

export interface SheetSection {
  readonly title: string
  readonly rows: readonly SheetRow[]
}

/** Every row of the sheet where the app runs, with the mouse of `navPreset`. */
export function shortcutSheet(where: Where, navPreset: NavPresetId): SheetSection[] {
  const commands = new Map<string, SheetRow[]>()
  for (const c of COMMAND_SPECS) {
    const chords = chordsOf(c, where)
    if (chords.length === 0) continue
    const group = paletteGroup(c)
    const row: SheetRow = {
      label: c.label,
      command: c.id,
      ways: chords.map((ch) => ({ keys: chordParts(ch, where.platform) })),
    }
    commands.set(group, [...(commands.get(group) ?? []), row])
  }
  const viewKeys: SheetRow[] = VIEW_KEYS.map((v) => ({
    label: v.label,
    ways: [{ keys: [...v.mods, v.key] }],
  }))
  return [
    ...[...commands].map(([title, rows]) => ({ title, rows })),
    { title: "View keys", rows: viewKeys },
    {
      title: `Mouse: ${NAV_PRESETS[navPreset].label.toLowerCase()}`,
      rows: mouseGestures(navPreset),
    },
    ...GESTURE_SECTIONS.map(({ title, ids }) => ({ title, rows: ids.map((id) => GESTURES[id]) })),
  ]
}

/** Other words a person types for a key. */
const ALIASES: Readonly<Record<string, readonly string[]>> = {
  mod: ["cmd", "command", "ctrl", "control"],
  ctrl: ["control"],
  alt: ["option", "opt"],
  escape: ["esc"],
  delete: ["del"],
  enter: ["return"],
  arrows: [
    "arrow",
    "arrowleft",
    "arrowright",
    "arrowup",
    "arrowdown",
    "left",
    "right",
    "up",
    "down",
  ],
  leftright: ["arrow", "left", "right"],
  updown: ["arrow", "up", "down"],
  arrowleft: ["left", "arrow"],
  arrowright: ["right", "arrow"],
  arrowup: ["up", "arrow"],
  arrowdown: ["down", "arrow"],
}

const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}°?]+/u)
    .filter(Boolean)

/** Every word that names a way's keys and pointer. */
function wayWords(way: Way, platform: Platform): string[] {
  return [
    ...way.keys.flatMap((k) => [
      k,
      ...(ALIASES[k] ?? []),
      ...keyLabel(k, platform).toLowerCase().split(/\s+/),
    ]),
    ...words(way.pointer ?? ""),
  ]
}

/** A typed query split into words; a glyph run such as "⇧⌘z" is one word per glyph. */
const queryWords = (query: string): string[] =>
  query
    .toLowerCase()
    .split(/[\s+]+/)
    .flatMap((w) => w.match(/[⌘⇧⌥⌃]|[^⌘⇧⌥⌃]+/gu) ?? [])

/** Whether every typed word starts a word of the row's name or names one of a way's keys. */
function rowMatches(row: SheetRow, typed: readonly string[], platform: Platform): boolean {
  const label = words(row.label)
  return row.ways.some((way) => {
    const keys = wayWords(way, platform)
    return typed.every(
      (t) =>
        label.some((w) => w.startsWith(t)) ||
        keys.some((k) => k === t || (t.length > 1 && k.startsWith(t))),
    )
  })
}

/** The sheet's rows that match `query`, in their sections; sections with none are dropped. */
export function filterSheet(
  sections: readonly SheetSection[],
  query: string,
  platform: Platform,
): SheetSection[] {
  const typed = queryWords(query)
  if (typed.length === 0) return [...sections]
  return sections.flatMap((s) => {
    const rows = s.rows.filter((r) => rowMatches(r, typed, platform))
    return rows.length === 0 ? [] : [{ title: s.title, rows }]
  })
}
