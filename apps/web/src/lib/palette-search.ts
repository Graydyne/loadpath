import type { CommandSpec } from "./commands"

/*
 * How ⌘K matches a query to a command: every typed word must start a word of the command's label
 * (best), its group or menu, or its keywords (weakest). No scattered subsequences ("setting" is not
 * in "Roller/Slider") and no command ids ("mesh.settings" is not words a person sees).
 */

/** The command bar menu a command sits in, as the palette heads its group. */
export const MENU_LABEL: Record<string, string> = {
  study: "Study",
  fixtures: "Fixtures",
  loads: "External Loads",
  mesh: "Mesh",
  run: "Run",
  results: "Results",
  report: "Report",
}

export interface PaletteFields {
  readonly label: string
  /** Group and menu: where the command lives, ranked below its label. */
  readonly words: readonly string[]
  /** Other words for it ("restraint" for a fixture), ranked last. */
  readonly keywords?: string
}

export const paletteFields = (c: CommandSpec): PaletteFields => ({
  label: c.label,
  words: [c.group, c.tab ? (MENU_LABEL[c.tab] ?? "") : ""],
  keywords: c.keywords ?? "",
})

const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)

/** 0 when any typed word matches nothing; otherwise higher for better matches. */
export function paletteScore(query: string, f: PaletteFields): number {
  const typed = wordsOf(query)
  if (typed.length === 0) return 1
  const label = f.label.toLowerCase()
  const labelWords = wordsOf(f.label)
  const place = f.words.flatMap(wordsOf)
  const other = wordsOf(f.keywords ?? "")
  let score = 1
  for (const t of typed) {
    if (label.startsWith(t)) score *= 1
    else if (labelWords.some((w) => w.startsWith(t))) score *= 0.8
    else if (place.some((w) => w.startsWith(t))) score *= 0.5
    else if (other.some((w) => w.startsWith(t))) score *= 0.4
    else return 0
  }
  return score
}

/** The heading a command sits under in the palette: its command bar menu, else its group. */
export const paletteGroup = (c: CommandSpec): string =>
  c.tab ? (MENU_LABEL[c.tab] ?? c.group) : c.group

/** The heading of the recent commands, above every other group. */
export const RECENT_GROUP = "Recent"

/** How many recent commands are remembered, and how many the palette shows. */
const REMEMBER = 5
const SHOW = 3

/** The recent ids after running `id`: newest first, each once, at most five. */
export const rememberRecent = (recent: readonly string[], id: string): readonly string[] =>
  [id, ...recent.filter((r) => r !== id)].slice(0, REMEMBER)

export interface Recents {
  /** Ids of the commands run last, newest first. */
  readonly recent: readonly string[]
  readonly canRun: (c: CommandSpec) => boolean
}

/**
 * The palette's list for a query: matching commands under their headings, the best-matching
 * heading first and the best match first within it; ties keep the registry order. With nothing
 * typed, the recent commands that can run now come first, under "Recent".
 */
export function rankPalette(
  query: string,
  commands: readonly CommandSpec[],
  recents?: Recents,
): { readonly group: string; readonly commands: readonly CommandSpec[] }[] {
  const scored = commands
    .map((c, i) => ({ c, i, score: paletteScore(query, paletteFields(c)) }))
    .filter((x) => x.score > 0)
    .toSorted((a, b) => b.score - a.score || a.i - b.i)
  const groups = new Map<string, CommandSpec[]>()
  for (const { c } of scored)
    groups.set(paletteGroup(c), [...(groups.get(paletteGroup(c)) ?? []), c])
  const ranked = [...groups].map(([group, cs]) => ({ group, commands: cs }))
  if (recents === undefined || query.trim() !== "") return ranked
  const recent = recents.recent
    .flatMap((id) => commands.filter((c) => c.id === id && recents.canRun(c)))
    .slice(0, SHOW)
  return recent.length === 0 ? ranked : [{ group: RECENT_GROUP, commands: recent }, ...ranked]
}
