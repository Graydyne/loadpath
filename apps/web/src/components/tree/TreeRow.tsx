import { AlertTriangle, Check, ChevronRight, MoreHorizontal } from "lucide-react"
import type { RowStatus } from "../../lib/tree-status"
import { Spinner } from "@/components/ui/spinner"
import { useRef, type KeyboardEvent, type ReactNode } from "react"
import type { Author, FaceId } from "@loadpath/contracts"
import { useUi } from "../../state/ui-store"
import type { Icon } from "../icons"
import { AuthorBadge } from "@/components/common/AuthorBadge"
import { ActionMenu, RowContextMenu, type MenuEntry } from "@/components/common/menus"
import { Tip } from "@/components/common/Tip"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

/** One row of the study tree, as StudyTree lays it out (visible rows, in order). */
export interface TreeRowSpec {
  readonly id: string
  readonly parentId: string | null
  readonly icon: Icon
  readonly label: ReactNode
  readonly summary?: ReactNode
  readonly author?: Author
  readonly warn?: string
  /** The warning blocks the run (lost faces): drawn in the fail colour, else a neutral triangle. */
  readonly broken?: boolean
  readonly dim?: boolean
  readonly selected?: boolean
  readonly open?: boolean
  readonly onToggle?: () => void
  readonly onSelect?: () => void
  readonly onEdit?: () => void
  readonly faces?: readonly FaceId[]
  readonly menu?: readonly MenuEntry[]
  readonly renaming?: boolean
  /** Starts inline rename (F2, menu). */
  readonly onRename?: () => void
  /** Commits a rename; an empty name cancels. */
  readonly onRenamed?: (name: string) => void
  readonly onDelete?: () => void
  readonly tone?: "fixture" | "load" | "default"
  /** The icon slot's status: a spinner while its work runs, a neutral check until seen. */
  readonly status?: RowStatus
}

/** Position in the tree for assistive tech; levels are 1-based. */
export interface TreePosition {
  readonly level: number
  readonly posInSet: number
  readonly setSize: number
}

const TONE = {
  fixture: "text-fixture",
  load: "text-load",
  default: "text-icon",
} as const

export function TreeRow({
  row: p,
  pos,
  tabIndex,
  rowRef,
  onKeyDown,
  onFocus,
}: {
  row: TreeRowSpec
  pos: TreePosition
  tabIndex: 0 | -1
  rowRef: (el: HTMLElement | null) => void
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void
  onFocus: () => void
}) {
  const setUi = useUi((s) => s.set)
  const IconC = p.icon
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
      aria-expanded={p.onToggle ? (p.open ?? false) : undefined}
      tabIndex={tabIndex}
      onClick={p.onSelect}
      onDoubleClick={p.onEdit}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
      onPointerEnter={() => p.faces && p.faces.length > 0 && setUi({ previewFaces: p.faces })}
      onPointerLeave={() => p.faces && setUi({ previewFaces: [] })}
      className={`group relative flex min-h-7 items-start gap-1.5 rounded-md py-[5px] pr-1 outline-none select-none focus-visible:[box-shadow:inset_0_0_0_1.5px_var(--brand)] ${
        p.selected ? "bg-brand-soft text-brand-ink" : "hover:bg-hover"
      }`}
      style={{ paddingLeft: 4 + (pos.level - 1) * 14 }}
    >
      {/* Every slot is one 18px line tall, so a wrapped name keeps its icons on its first line. */}
      <span className={`flex h-[18px] w-3.5 shrink-0 items-center justify-center ${dim}`}>
        {p.onToggle ? (
          <Button
            variant="ghost"
            tabIndex={-1}
            aria-label={p.open ? "Collapse" : "Expand"}
            onClick={(e) => {
              e.stopPropagation()
              p.onToggle?.()
            }}
            className="size-4 rounded-[3px] p-0 text-faint hover:bg-transparent"
          >
            <ChevronRight
              className={`size-3! transition-transform duration-150 ${p.open ? "rotate-90" : ""}`}
            />
          </Button>
        ) : null}
      </span>
      {/* Status swaps the icon in place: same 16px slot, so the row never shifts. */}
      <span className={`flex h-[18px] w-4 shrink-0 items-center justify-center ${dim}`}>
        {p.status === "busy" ? (
          <Spinner className="text-dim" label="Running" />
        ) : p.status === "done-unseen" ? (
          <Check className="size-3.5 text-dim" strokeWidth={2.5} aria-label="Done" />
        ) : (
          <IconC size={16} className={`size-4 ${TONE[p.tone ?? "default"]}`} />
        )}
      </span>
      {p.renaming ? (
        <RenameInput
          initial={typeof p.label === "string" ? p.label : ""}
          onDone={(name) => p.onRenamed?.(name)}
        />
      ) : (
        // SolidWorks names are long ("Factor of Safety1 (-Max von Mises Stress-)"): wrap, never cut.
        <span className={`min-w-0 flex-1 leading-[18px] break-words ${dim}`}>{p.label}</span>
      )}
      {p.summary ? (
        // Secondary text only on hover, focus or selection (DESIGN.md density rules). Its space is
        // kept while hidden, so revealing it never resizes the content-sized tree.
        <span
          className={`tnum invisible shrink-0 text-caption leading-[18px] whitespace-nowrap text-faint group-hover:visible group-focus-visible:visible group-aria-selected:visible group-aria-selected:text-brand-ink ${dim}`}
        >
          {p.summary}
        </span>
      ) : null}
      {p.warn ? (
        <Tip label={p.warn}>
          <span
            className={`flex h-[18px] shrink-0 items-center ${p.broken ? "text-fail" : "text-dim"}`}
            role="img"
            aria-label={p.warn}
          >
            <AlertTriangle size={13} />
          </span>
        </Tip>
      ) : null}
      {p.author ? (
        <span className="flex h-[18px] shrink-0 items-center">
          <AuthorBadge author={p.author} focusable={false} />
        </span>
      ) : null}
      {p.menu ? (
        <ActionMenu
          align="end"
          trigger={
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="More"
              onClick={(e) => e.stopPropagation()}
              className="invisible -my-[3px] shrink-0 text-dim group-focus-within:visible group-hover:visible aria-expanded:visible"
            >
              <MoreHorizontal />
            </Button>
          }
          items={p.menu}
        />
      ) : (
        // Keep the menu button's slot, so author glyphs line up down the tree.
        <span aria-hidden className="w-6 shrink-0" />
      )}
    </div>
  )
  return (
    <li className="list-none" role="none">
      {p.menu ? <RowContextMenu items={p.menu}>{row}</RowContextMenu> : row}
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
