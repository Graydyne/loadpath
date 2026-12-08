import type { MenuEntry } from "@/components/common/menus"
import { SAMPLE_NAMES, SAMPLES, type SampleName } from "@loadpath/contracts"
import { commandById, labelOf, shortcutOf, type CommandSpec, type Ctx } from "@/lib/commands"

/**
 * A command as a menu row, the one way every menu (the command bar's, the title bar's File menu)
 * lists commands: its icon, its disabled reason as the menu's note, its shortcut, and its on state
 * as a check or, for one of a set, a radio.
 */
export function commandEntry(c: CommandSpec, ctx: Ctx): MenuEntry {
  const reason = c.disabledReason?.(ctx) ?? null
  return {
    label: labelOf(c, ctx),
    icon: c.icon,
    onSelect: () => c.run(ctx),
    disabled: reason !== null,
    ...(reason ? { hint: reason } : {}),
    ...shortcutOf(c),
    ...(c.active ? { checked: c.active(ctx) } : {}),
    ...(c.radio ? { radio: true } : {}),
  }
}

/** A sample's row in File › Open sample: its title, capitalised ("Robot arm link", "L-bracket"). */
export const sampleLabel = (name: SampleName): string => {
  const title = SAMPLES[name].title
  return title.charAt(0).toUpperCase() + title.slice(1)
}

/** File › Open sample: one row per bundled sample, in SAMPLE_NAMES order (the default first). */
export function sampleMenu(ctx: Ctx): MenuEntry {
  return {
    label: "Open sample",
    icon: "sample",
    onSelect: () => undefined,
    submenu: SAMPLE_NAMES.map((name) => ({
      ...commandEntry(commandById(`geometry.sample.${name}`), ctx),
      label: sampleLabel(name),
    })),
  }
}
