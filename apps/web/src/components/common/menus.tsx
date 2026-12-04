import type { ReactElement } from "react"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { shortcutLabel } from "@/lib/shortcuts"
import { Icon, type IconName } from "../icon"

/**
 * One menu row. The same list drives a row's "…" menu and its right-click menu. Every row has an
 * icon (a required field, so a menu without one does not compile) and a sentence-case label
 * (test/menu-labels.test.ts).
 */
export interface MenuEntry {
  readonly label: string
  readonly icon: IconName
  readonly onSelect: () => void
  readonly shortcut?: string
  readonly disabled?: boolean
  readonly danger?: boolean
  /** A switch: shows a check while on. */
  readonly checked?: boolean
  /**
   * One choice of a set where exactly one is on (the colormap): its group, between separators,
   * is a radio group and `checked` marks the current one.
   */
  readonly radio?: boolean
  readonly separatorBefore?: boolean
  /** Why the row is disabled. Never shown on the row: the menu states each distinct reason once, at the top. */
  readonly hint?: string
}

/** The distinct reasons the menu's disabled rows give, in order. */
function reasons(items: readonly MenuEntry[]): string[] {
  return [...new Set(items.flatMap((it) => (it.disabled && it.hint ? [it.hint] : [])))]
}

/** Split entries into groups at each `separatorBefore` (shadcn wants items inside groups). */
function groups(items: readonly MenuEntry[]): MenuEntry[][] {
  const out: MenuEntry[][] = [[]]
  for (const it of items) {
    if (it.separatorBefore && (out.at(-1)?.length ?? 0) > 0) out.push([])
    out.at(-1)?.push(it)
  }
  return out
}

export function ActionMenu({
  trigger,
  items,
  align = "start",
  side = "bottom",
}: {
  trigger: ReactElement<Record<string, unknown>>
  items: readonly MenuEntry[]
  align?: "start" | "end" | "center"
  side?: "top" | "bottom"
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={trigger} />
      <DropdownMenuContent align={align} side={side} className="min-w-56">
        {reasons(items).length > 0 ? (
          <DropdownMenuGroup>
            {reasons(items).map((r) => (
              <DropdownMenuLabel
                key={r}
                className="max-w-72 px-2 py-1.5 text-xs font-normal text-pretty text-dim"
              >
                {r}
              </DropdownMenuLabel>
            ))}
            <DropdownMenuSeparator />
          </DropdownMenuGroup>
        ) : null}
        {groups(items).map((g, gi) => {
          const sep = gi > 0 ? <DropdownMenuSeparator /> : null
          if (g.length > 0 && g.every((it) => it.radio))
            return (
              <DropdownMenuGroup key={gi}>
                {sep}
                <DropdownMenuRadioGroup value={g.find((it) => it.checked)?.label ?? ""}>
                  {g.map((it) => (
                    <DropdownMenuRadioItem
                      key={it.label}
                      value={it.label}
                      disabled={it.disabled ?? false}
                      onClick={it.onSelect}
                      className="whitespace-nowrap"
                    >
                      <Icon name={it.icon} size="md" />
                      {it.label}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuGroup>
            )
          return (
            <DropdownMenuGroup key={gi}>
              {sep}
              {g.map((it) =>
                it.checked !== undefined ? (
                  <DropdownMenuCheckboxItem
                    key={it.label}
                    checked={it.checked}
                    disabled={it.disabled ?? false}
                    onClick={it.onSelect}
                    className="whitespace-nowrap"
                  >
                    <Icon name={it.icon} size="md" />
                    {it.label}
                  </DropdownMenuCheckboxItem>
                ) : (
                  <DropdownMenuItem
                    key={it.label}
                    variant={it.danger ? "destructive" : "default"}
                    disabled={it.disabled ?? false}
                    onClick={it.onSelect}
                    className="whitespace-nowrap"
                  >
                    <Icon name={it.icon} size="md" />
                    {it.label}
                    {it.shortcut ? (
                      <DropdownMenuShortcut>{shortcutLabel(it.shortcut)}</DropdownMenuShortcut>
                    ) : null}
                  </DropdownMenuItem>
                ),
              )}
            </DropdownMenuGroup>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function RowContextMenu({
  children,
  items,
}: {
  children: ReactElement<Record<string, unknown>>
  items: readonly MenuEntry[]
}) {
  return (
    <ContextMenu>
      <ContextMenuTrigger render={children} />
      <ContextMenuContent className="min-w-44">
        {groups(items).map((g, gi) => (
          <ContextMenuGroup key={gi}>
            {gi > 0 ? <ContextMenuSeparator /> : null}
            {g.map((it) => (
              <ContextMenuItem
                key={it.label}
                variant={it.danger ? "destructive" : "default"}
                disabled={it.disabled ?? false}
                onClick={it.onSelect}
              >
                <Icon name={it.icon} size="md" />
                {it.label}
                {it.shortcut ? (
                  <ContextMenuShortcut>{shortcutLabel(it.shortcut)}</ContextMenuShortcut>
                ) : null}
              </ContextMenuItem>
            ))}
          </ContextMenuGroup>
        ))}
      </ContextMenuContent>
    </ContextMenu>
  )
}
