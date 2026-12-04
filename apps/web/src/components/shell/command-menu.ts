import type { MenuEntry } from "@/components/common/menus"
import type { CommandSpec, Ctx } from "@/lib/commands"

/**
 * A command as a menu row, the one way every menu (the command bar's, the title bar's File menu)
 * lists commands: its icon, its disabled reason as the menu's note, its shortcut, and its on state
 * as a check or, for one of a set, a radio.
 */
export function commandEntry(c: CommandSpec, ctx: Ctx): MenuEntry {
  const reason = c.disabledReason?.(ctx) ?? null
  return {
    label: c.label,
    icon: c.icon,
    onSelect: () => c.run(ctx),
    disabled: reason !== null,
    ...(reason ? { hint: reason } : {}),
    ...(c.shortcut ? { shortcut: c.shortcut } : {}),
    ...(c.active ? { checked: c.active(ctx) } : {}),
    ...(c.radio ? { radio: true } : {}),
  }
}
