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
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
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
  /** Rows that open beside this one ("Add fixture here ▸"); `onSelect` is then unused. */
  readonly submenu?: readonly MenuEntry[]
  /** Called with true while the row is pointed at or focused, false after: a live preview. */
  readonly onPreview?: (on: boolean) => void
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
  open,
  onOpenChange,
}: {
  trigger: ReactElement<Record<string, unknown>>
  items: readonly MenuEntry[]
  align?: "start" | "end" | "center"
  side?: "top" | "bottom"
  /** Controlled open state, for a menu a shortcut opens (the Views menu on Space). */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  return (
    <DropdownMenu
      {...(open === undefined ? {} : { open })}
      {...(onOpenChange ? { onOpenChange } : {})}
    >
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

/** One row of a `PointMenu`: an item, a check, or a submenu of rows. */
function PointRow({ it }: { it: MenuEntry }) {
  const preview = it.onPreview
  const live =
    preview === undefined
      ? {}
      : {
          onPointerEnter: () => preview(true),
          onPointerLeave: () => preview(false),
          onFocus: () => preview(true),
          onBlur: () => preview(false),
        }
  if (it.submenu !== undefined)
    return (
      <DropdownMenuSub>
        <DropdownMenuSubTrigger disabled={it.disabled ?? false} className="whitespace-nowrap">
          <Icon name={it.icon} size="md" />
          {it.label}
        </DropdownMenuSubTrigger>
        <DropdownMenuSubContent className="min-w-44">
          {it.submenu.map((sub) => (
            <PointRow key={sub.label} it={sub} />
          ))}
        </DropdownMenuSubContent>
      </DropdownMenuSub>
    )
  if (it.checked !== undefined)
    return (
      <DropdownMenuCheckboxItem
        checked={it.checked}
        disabled={it.disabled ?? false}
        onClick={it.onSelect}
        className="whitespace-nowrap"
      >
        <Icon name={it.icon} size="md" />
        {it.label}
      </DropdownMenuCheckboxItem>
    )
  return (
    <DropdownMenuItem
      variant={it.danger ? "destructive" : "default"}
      disabled={it.disabled ?? false}
      onClick={it.onSelect}
      className="whitespace-nowrap"
      {...live}
    >
      <Icon name={it.icon} size="md" />
      {it.label}
      {it.shortcut ? (
        <DropdownMenuShortcut>{shortcutLabel(it.shortcut)}</DropdownMenuShortcut>
      ) : null}
    </DropdownMenuItem>
  )
}

/**
 * A menu that opens at a point rather than under a button: the viewport's right-click menu and
 * Select Other, opened by a click or from the keyboard (Shift+F10). The same `MenuEntry` rows as
 * the tree's menus, with submenus. `x` and `y` are client pixels; the popup is anchored to that
 * point as a virtual element, so it has no trigger.
 */
export function PointMenu({
  x,
  y,
  items,
  label,
  onClose,
}: {
  x: number
  y: number
  items: readonly MenuEntry[]
  /** The menu's accessible name: what it is for. */
  label: string
  onClose: () => void
}) {
  const anchor = { getBoundingClientRect: () => DOMRect.fromRect({ x, y, width: 0, height: 0 }) }
  return (
    <DropdownMenu
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DropdownMenuContent
        anchor={anchor}
        align="start"
        side="bottom"
        sideOffset={2}
        className="w-auto min-w-56"
        aria-label={label}
      >
        {groups(items).map((g, gi) => (
          <DropdownMenuGroup key={gi}>
            {gi > 0 ? <DropdownMenuSeparator /> : null}
            {g.map((it) => (
              <PointRow key={it.label} it={it} />
            ))}
          </DropdownMenuGroup>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
