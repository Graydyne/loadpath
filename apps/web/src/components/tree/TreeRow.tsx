import type { RowStatus } from "../../lib/tree-status"
import type { Abilities, TreeAction, TreeMenuItem, TreePosition } from "../../lib/tree-model"
import { Spinner } from "@/components/ui/spinner"
import { useRef, type KeyboardEvent, type ReactNode } from "react"
import type { Author, FaceId } from "@loadpath/contracts"
import { useUi } from "../../state/ui-store"
import { Icon, type IconName } from "../icon"
import { AgentMark } from "@/components/common/AgentMark"
import { ActionMenu, RowContextMenu, type MenuEntry } from "@/components/common/menus"
import { Tip } from "@/components/common/Tip"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

export type { TreePosition }

/**
 * How one row looks, as StudyTree derives it from a tree node: data only. What the row can do
 * (`can`, `menu`) comes from the node's kind; every action goes out through `onAction`.
 */
export interface TreeRowSpec {
  readonly id: string
  readonly parentId: string | null
  readonly icon: IconName
  readonly label: ReactNode
  /** The full name as plain text: the row's title, since the label truncates to one line. */
  readonly name?: string
  /** More about the row ("26,001 elements"): in its tooltip, never as grey text beside the name. */
  readonly summary?: string | null
  /** The agent that changed this row in its current turn (lib/agent-turn): the agent marker. */
  readonly agent?: Author | null
  readonly warn?: string | null
  /** The warning blocks the run (lost faces): drawn in the fail colour, else a neutral triangle. */
  readonly broken?: boolean
  readonly dim?: boolean
  readonly selected?: boolean
  /** Whether its children show; read only where `can.toggle`. */
  readonly open?: boolean
  readonly faces?: readonly FaceId[]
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
  const can = p.can ?? NOTHING
  const menu: readonly MenuEntry[] = (p.menu ?? []).map(({ action, ...m }) => ({
    ...m,
    onSelect: () => onAction(action),
  }))
  // Dimming goes on the contents, not the row, so the focus ring keeps full strength.
  const dim = p.dim ? "opacity-45" : ""
  const row = (
    <div
      ref={rowRef}
      role="treeitem"
      aria-level={pos.level}
      aria-posinset={pos.posInSet}
      aria-setsize={pos.setSize}
      aria-selected={p.selected ?? false}
      aria-expanded={can.toggle ? (p.open ?? false) : undefined}
      tabIndex={tabIndex}
      title={p.summary ? `${p.name ?? ""} (${p.summary})` : p.name}
      onClick={() => onAction({ type: "select" })}
      onDoubleClick={can.edit ? () => onAction({ type: "edit" }) : undefined}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
      onPointerEnter={() => p.faces && setPreview("tree", p.faces)}
      onPointerLeave={() => p.faces && setPreview("tree", null)}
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
              className={`transition-transform duration-150 ${p.open ? "rotate-90" : ""}`}
            />
          </Button>
        ) : null}
      </span>
      {/* The icon is only ever the icon: status lives in the fixed slot on the right. */}
      <span className={`flex size-4 shrink-0 items-center justify-center ${dim}`}>
        <Icon name={p.icon} size="md" className="text-icon" />
      </span>
      {p.renaming ? (
        <RenameInput
          initial={typeof p.label === "string" ? p.label : ""}
          onDone={(name) => onAction({ type: "renamed", name })}
        />
      ) : (
        <span className={`min-w-0 flex-1 truncate ${dim}`}>{p.label}</span>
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
      {menu.length > 0 ? (
        // Over the status columns while hovered or focused, so it reserves no gutter at rest.
        <ActionMenu
          align="end"
          trigger={
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="More"
              onClick={(e) => e.stopPropagation()}
              className="invisible absolute right-1 bg-panel text-dim group-focus-within:visible group-hover:visible aria-expanded:visible"
            >
              <Icon name="ellipsis" size="xs" />
            </Button>
          }
          items={menu}
        />
      ) : null}
    </div>
  )
  return (
    <li className="list-none" role="none">
      {menu.length > 0 ? <RowContextMenu items={menu}>{row}</RowContextMenu> : row}
    </li>
  )
}

/** Inline rename. Ends exactly once: Enter or blur commits, Escape cancels (empty name). */
function RenameInput({ initial, onDone }: { initial: string; onDone: (name: string) => void }) {
  const done = useRef(false)
  const finish = (name: string) => {
    if (done.current) return
    done.current = true
    onDone(name)
  }
  return (
    <Input
      autoFocus
      defaultValue={initial}
      onClick={(e) => e.stopPropagation()}
      onBlur={(e) => finish(e.currentTarget.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(e.currentTarget.value)
        if (e.key === "Escape") finish("")
        e.stopPropagation()
      }}
      aria-label="New name"
      className="-my-0.5 h-[22px] min-w-0 flex-1 rounded-sm px-1 text-sm"
    />
  )
}
