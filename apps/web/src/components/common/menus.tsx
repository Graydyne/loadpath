import type { ReactElement, ReactNode } from "react"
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
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { shortcutLabel } from "@/lib/shortcuts"

/** One menu row. The same list drives a row's "…" menu and its right-click menu. */
export interface MenuEntry {
  readonly label: string
  readonly onSelect: () => void
  readonly icon?: ReactNode
  readonly shortcut?: string
  readonly disabled?: boolean
  readonly danger?: boolean
  readonly checked?: boolean
  readonly separatorBefore?: boolean
  readonly hint?: string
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
      <DropdownMenuContent align={align} side={side} className="min-w-48">
        {groups(items).map((g, gi) => (
          <DropdownMenuGroup key={gi}>
            {gi > 0 ? <DropdownMenuSeparator /> : null}
            {g.map((it) =>
              it.checked !== undefined ? (
                <DropdownMenuCheckboxItem
                  key={it.label}
                  checked={it.checked}
                  disabled={it.disabled ?? false}
                  onClick={it.onSelect}
                >
                  {it.label}
                  {it.hint ? <DropdownMenuShortcut>{it.hint}</DropdownMenuShortcut> : null}
                </DropdownMenuCheckboxItem>
              ) : (
                <DropdownMenuItem
                  key={it.label}
                  variant={it.danger ? "destructive" : "default"}
                  disabled={it.disabled ?? false}
                  onClick={it.onSelect}
                >
                  {it.icon}
                  {it.label}
                  {it.shortcut ? (
                    <DropdownMenuShortcut>{shortcutLabel(it.shortcut)}</DropdownMenuShortcut>
                  ) : it.hint ? (
                    <DropdownMenuShortcut>{it.hint}</DropdownMenuShortcut>
                  ) : null}
                </DropdownMenuItem>
              ),
            )}
          </DropdownMenuGroup>
        ))}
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
                {it.icon}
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
