import type { RowStatus } from "../../lib/tree-status"
import type { Abilities, TreeAction, TreeMenuItem, TreePosition } from "../../lib/tree-model"
import { Spinner } from "@/components/ui/spinner"
import { useId, useRef, type KeyboardEvent } from "react"
import type { Author, FaceId } from "@loadpath/contracts"
import { useUi } from "../../state/ui-store"
import { Icon, type IconName } from "../icon"
import { AgentMark } from "@/components/common/AgentMark"
import { MiddleName } from "@/components/common/MiddleName"
import { ActionMenu, RowContextMenu, type MenuEntry } from "@/components/common/menus"
import { gestureOf } from "@/lib/tree-selection"
import { HERE } from "@/lib/shortcuts"
import { Tip } from "@/components/common/Tip"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Toggle } from "@/components/ui/toggle"
import { renameEnd, type RenameEnd } from "./tree-keys"

export type { TreePosition }

/**
 * How one row looks, as StudyTree derives it from a tree node: data only. What the row can do
 * (`can`, `menu`) comes from the node's kind; every action goes out through `onAction`.
 */
export interface TreeRowSpec {
  readonly id: string
  readonly parentId: string | null
  readonly icon: IconName
  readonly label: string
  /** "middle" for a file or set name, which differs at its end; other names end-truncate. */
  readonly cut?: "end" | "middle"
  /**
   * The row's hover text: its full name (the label truncates to one line) and, where it helps,
   * one detail ("Mesh (26,001 elements)"), each said once. Never grey text beside the name.
   */
  readonly title: string
  /** The agent that changed this row in its current turn (lib/agent-turn): the agent marker. */
  readonly agent?: Author | null
  readonly warn?: string | null
  /** The warning blocks the run (lost faces): drawn in the fail colour, else a neutral triangle. */
  readonly broken?: boolean
  /**
   * Whether the item is suppressed, for rows that can be: drawn dimmed, with a toggle at the row's
   * end that shows on hover and stays while it is on. Left out on rows that cannot be suppressed.
   */
  readonly suppressed?: boolean
  readonly selected?: boolean
  /** Whether its children show; read only where `can.toggle`. */
  readonly open?: boolean
  readonly faces?: readonly FaceId[]
  /** Hovering the row outlines its faces in the view: a body of an assembly. */
  readonly outline?: boolean
  readonly renaming?: boolean
  /** The status slot's state: a spinner while its work runs, a neutral check until seen. */
  readonly status?: RowStatus
  readonly can?: Abilities
  readonly menu?: readonly TreeMenuItem[]
}

const NOTHING: Abilities = { toggle: false, edit: false, rename: false, delete: false }

export function TreeRow({
  row: p,
  pos,
  tabIndex,
  rowRef,
  onKeyDown,
  onFocus,
  onAction = () => undefined,
}: {
  row: TreeRowSpec
  pos: TreePosition
  tabIndex: 0 | -1
  rowRef: (el: HTMLElement | null) => void
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void
  onFocus: () => void
  onAction?: (action: TreeAction) => void
}) {
  const setPreview = useUi((s) => s.setPreview)
  const setOutline = useUi((s) => s.setOutline)
  const nameId = useId()
  const can = p.can ?? NOTHING
  const menu: readonly MenuEntry[] = (p.menu ?? []).map(({ action, ...m }) => ({
    ...m,
    onSelect: () => onAction(action),
  }))
  // Dimming goes on the contents, not the row, so the focus ring keeps full strength.
  const dim = p.suppressed === true ? "opacity-45" : ""
  const name = p.label
  const row = (
    <div
      ref={rowRef}
      role="treeitem"
      data-row-id={p.id}
      // Named by its label alone: the menu and toggle that show on hover are not part of its name.
      aria-labelledby={p.renaming ? undefined : nameId}
      aria-level={pos.level}
      aria-posinset={pos.posInSet}
      aria-setsize={pos.setSize}
      aria-selected={p.selected ?? false}
      aria-expanded={can.toggle ? (p.open ?? false) : undefined}
      tabIndex={tabIndex}
      title={p.title}
      onClick={(e) => onAction({ type: "select", how: gestureOf(e, HERE.platform === "mac") })}
      onDoubleClick={can.edit ? () => onAction({ type: "edit" }) : undefined}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
      onPointerEnter={() => {
        if (p.faces) setPreview("tree", p.faces)
        if (p.outline && p.faces) setOutline(p.faces)
      }}
      onPointerLeave={() => {
        if (p.faces) setPreview("tree", null)
        if (p.outline) setOutline([])
      }}
      // One 28px line (DESIGN.md "Compact rows"): the name truncates, its full text is the title.
      className={`group relative flex h-7 items-center gap-1.5 rounded-md pr-1 outline-none select-none focus-visible:[box-shadow:inset_0_0_0_1.5px_var(--brand)] ${
        p.selected ? "bg-brand-soft text-brand-ink" : "hover:bg-hover"
      }`}
      style={{ paddingLeft: 4 + (pos.level - 1) * 14 }}
    >
      <span className={`flex w-3.5 shrink-0 items-center justify-center ${dim}`}>
        {can.toggle ? (
          <Button
            variant="ghost"
            tabIndex={-1}
            aria-label={p.open ? "Collapse" : "Expand"}
            onClick={(e) => {
              e.stopPropagation()
              onAction({ type: "toggle" })
            }}
            className="size-4 rounded-[3px] p-0 text-faint hover:bg-transparent"
          >
            <Icon
              name="chevron-right"
              size="xs"
              // Turns at once, like the rows it shows: a tree is walked from the keyboard.
              className={p.open ? "rotate-90" : ""}
            />
          </Button>
        ) : null}
      </span>
      {/* The icon is only ever the icon: status lives in the fixed slot on the right. */}
      <span className={`flex size-4 shrink-0 items-center justify-center ${dim}`}>
        <Icon name={p.icon} size="md" className="text-icon" />
      </span>
      {p.renaming ? (
        <RenameInput initial={p.label} onDone={(end) => onAction({ type: "renamed", end })} />
      ) : (
        <span id={nameId} className={`min-w-0 flex-1 truncate ${dim}`}>
          {p.cut === "middle" ? <MiddleName name={p.label} /> : p.label}
        </span>
      )}
      {/* Two fixed 16px columns, the same meaning on every row: status (running, warning, done
          but unseen), then the agent marker. */}
      <span className={`flex w-4 shrink-0 items-center justify-center ${dim}`}>
        {p.status === "busy" ? (
          <Spinner className="text-dim" label="Running" />
        ) : p.warn ? (
          <Tip label={p.warn}>
            <span
              className={`flex items-center ${p.broken ? "text-fail" : "text-dim"}`}
              role="img"
              aria-label={p.warn}
            >
              <Icon name="triangle-alert" size="sm" />
            </span>
          </Tip>
        ) : p.status === "done-unseen" ? (
          <Icon name="check" size="sm" label="Done" className="text-foreground" />
        ) : null}
      </span>
      <span className="flex w-4 shrink-0 items-center justify-center">
        {p.agent ? (
          <Tip label={`Changed by ${p.agent.name} just now`}>
            <span role="img" aria-label={`Changed by ${p.agent.name}`} className="flex">
              <AgentMark />
            </span>
          </Tip>
        ) : null}
      </span>
      {/* Over the status columns while hovered or focused, so they reserve no gutter at rest:
          the menu, then the suppress toggle in the agent column's place, which stays while on. */}
      <span className="absolute right-1 flex items-center gap-0.5">
        {menu.length > 0 ? (
          <ActionMenu
            align="end"
            trigger={
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label="More"
                onClick={(e) => e.stopPropagation()}
                className="invisible bg-panel text-dim group-focus-within:visible group-hover:visible aria-expanded:visible"
              >
                <Icon name="ellipsis" size="xs" />
              </Button>
            }
            items={menu}
          />
        ) : null}
        {p.suppressed === undefined ? null : (
          <Toggle
            size="sm"
            tabIndex={-1}
            pressed={p.suppressed}
            onPressedChange={(on) => onAction({ type: "suppress", suppressed: on })}
            onClick={(e) => e.stopPropagation()}
            aria-label={`${p.suppressed ? "Unsuppress" : "Suppress"} ${name}`}
            className={`size-6 min-w-6 bg-panel p-0 text-dim ${p.suppressed ? "" : "invisible group-focus-within:visible group-hover:visible"}`}
          >
            <Icon name="eye-off" size="xs" />
          </Toggle>
        )}
      </span>
    </div>
  )
  return (
    <li className="list-none" role="none">
      {menu.length > 0 ? <RowContextMenu items={menu}>{row}</RowContextMenu> : row}
    </li>
  )
}

/**
 * Inline rename, the whole name selected. Ends exactly once (`RenameEnd`): Enter or leaving the
 * field keeps the name, Escape keeps the old one, Tab and Shift+Tab keep it and move on.
 */
function RenameInput({ initial, onDone }: { initial: string; onDone: (end: RenameEnd) => void }) {
  const done = useRef(false)
  const finish = (end: RenameEnd) => {
    if (done.current) return
    done.current = true
    onDone(end)
  }
  return (
    <Input
      autoFocus
      defaultValue={initial}
      onFocus={(e) => e.currentTarget.select()}
      onClick={(e) => e.stopPropagation()}
      onBlur={(e) => finish({ kind: "commit", name: e.currentTarget.value })}
      onKeyDown={(e) => {
        e.stopPropagation()
        const end = renameEnd(e.key, e.shiftKey, e.currentTarget.value)
        if (end === null) return
        e.preventDefault()
        finish(end)
      }}
      aria-label="New name"
      className="-my-0.5 h-[22px] min-w-0 flex-1 rounded-sm px-1 text-sm"
    />
  )
}
