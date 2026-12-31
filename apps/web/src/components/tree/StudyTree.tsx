import { useEffect, useRef, useState, type ReactNode } from "react"
import { plotLabel, plotName } from "@loadpath/viewport"
import { type Author, type FaceId, isPerson } from "@loadpath/contracts"
import { THERMAL_UI, loadUi, supportUi } from "../../lib/item-kinds"
import {
  abilitiesOf,
  menuOf,
  positions,
  treeModel,
  visibleNodes,
  type TreeAction,
  type TreeNode,
} from "../../lib/tree-model"
import type { ItemView } from "../../lib/study-view"
import type { StudySnapshot } from "../../protocol"
import { exec, jobOf, stillShown, useSession } from "../../state/session-store"
import { editedItem, editorOf, type Editor } from "../../state/editor"
import { type Plot, useUi } from "../../state/ui-store"
import { Icon, type IconName } from "../icon"
import { FADE_EDGES, fadeEdges } from "@/lib/fade-edges"
import { TREE_WIDTH } from "@/lib/panels"
import { useCompact } from "@/lib/compact"
import { Button } from "@/components/ui/button"
import { TreeRow, type TreeRowSpec } from "./TreeRow"
import { renameStep, type TreeKeyRow } from "./tree-keys"
import { centredScrollTop, revealBehavior } from "@/lib/reveal"
import { useTreeKeyboard } from "./useTreeKeyboard"
import {
  bulkMenu,
  onlyRow,
  selectedInOrder,
  selectRow,
  type TreeSelection,
} from "@/lib/tree-selection"
import { bulkDelete, bulkSuppress, sharedFields } from "@/lib/shared-fields"

const PLOT_ICON: { readonly [P in Plot]: IconName } = {
  vonMises: "stress",
  displacement: "displacement",
  safetyFactor: "safety-factor",
  error: "mesh-control",
  principalMax: "stress",
  principalMin: "stress",
  plasticStrain: "stress",
  damage: "safety-factor",
  temperature: "plot-temperature",
  heatFlux: "plot-heat-flux",
}

const itemIcon = (v: ItemView): IconName =>
  v.kind === "support"
    ? supportUi(v.command.kind).icon
    : v.kind === "load"
      ? loadUi(v.command.kind).icon
      : v.kind === "thermal"
        ? THERMAL_UI[v.command.kind].icon
        : "mesh-control"

const itemEditor = (v: ItemView): Editor =>
  v.kind === "support"
    ? { kind: "fixture", target: { edit: v.id } }
    : v.kind === "load"
      ? { kind: "load", target: { edit: v.id } }
      : v.kind === "thermal"
        ? { kind: "thermal", target: { edit: v.id } }
        : { kind: "refine", target: { edit: v.id } }

/** A row's hover text: its name and, when there is one, its detail in parentheses. */
const withDetail = (name: string, detail: string | null | undefined) =>
  detail ? `${name} (${detail})` : name

/** How a node looks: its icon, label and hover text. */
function looks(n: TreeNode): Pick<
  TreeRowSpec,
  "icon" | "label" | "cut" | "title" | "warn" | "outline"
> & {
  readonly author?: Author | null
} {
  switch (n.kind) {
    case "study":
      return { icon: "study", label: n.name, title: `${n.name} (-Default-)` }
    case "part": {
      const material = n.material ?? "No material"
      return {
        icon: "part",
        label: n.file,
        cut: "middle",
        title: `${n.file} (${[n.size, material, n.params].filter((w) => w).join("; ")})`,
        author: n.author,
        warn: n.warn,
      }
    }
    case "body": {
      const material = n.material ?? "No material"
      return {
        icon: "part",
        label: `${n.name} · ${material}`,
        cut: "middle",
        title: `${n.name} (${material})`,
        warn: n.warn,
        outline: true,
      }
    }
    case "connection":
      return {
        icon: "named-set",
        label: n.label,
        cut: "middle",
        title: n.connection.reason,
        warn: n.warn,
      }
    case "connector":
      return {
        icon: "link",
        label: n.connector.label,
        cut: "middle",
        title: n.connector.sentence,
        author: n.connector.createdBy,
        warn: n.warn,
      }
    case "namedSet":
      return {
        icon: "named-set",
        label: n.name,
        cut: "middle",
        title: withDetail(n.name, n.summary),
        author: n.author,
        warn: n.warn,
      }
    case "folder":
      return {
        icon: n.id === "mesh" ? "mesh" : "folder",
        label: FOLDER_TITLE[n.id],
        title: withDetail(FOLDER_TITLE[n.id], n.summary),
        warn: n.warn,
      }
    case "item":
      return {
        icon: itemIcon(n.item),
        label: n.item.label,
        title: withDetail(n.item.label, n.summary),
        author: n.item.createdBy,
        warn: n.warn,
      }
    case "result":
      return {
        icon: PLOT_ICON[n.plot],
        label: plotLabel(n.plot),
        title: plotName(n.plot),
        warn: n.warn,
      }
  }
}

const FOLDER_TITLE = {
  connections: "Connections",
  connectors: "Connectors",
  fixtures: "Fixtures",
  loads: "External Loads",
  thermals: "Thermal Loads",
  mesh: "Mesh",
  results: "Results",
} as const

export function StudyTree() {
  const snap = useSession((s) => s.snapshot)
  if (!snap) return <TreeFrame title="Study" />
  return <StudyTreeRows snap={snap} />
}

function StudyTreeRows({ snap }: { snap: StudySnapshot }) {
  const run = useSession((s) => jobOf(s)?.stage ?? null)
  const turn = useSession((s) => s.agentTurn)
  const unseen = useUi((s) => s.unseenDone)
  const editor = useUi((s) => editorOf(s.mode))
  const plot = useUi((s) => s.plot)
  const openEditor = useUi((s) => s.openEditor)
  const markSeen = useUi((s) => s.markSeen)
  const setSelection = useUi((s) => s.setSelection)
  const showPlot = useUi((s) => s.showPlot)
  const hidePlot = useUi((s) => s.hidePlot)
  const setOpen = useUi((s) => s.setOpen)
  const showMesh = useUi((s) => s.showMesh)
  const showMeshQuality = useUi((s) => s.showMeshQuality)
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())
  // Which rows are selected lives in the UI store: the Properties panel edits several items
  // together, and an undo selects the row it changed (lib/tree-selection).
  const treeSelection = useUi((s) => s.treeSelection)
  const selectRows = useUi((s) => s.selectRows)
  const setSelected = (id: string | null) => selectRows(id === null ? null : onlyRow(id))
  const isRowSelected = (id: string) => treeSelection?.ids.has(id) ?? false
  const [renaming, setRenaming] = useState<string | null>(null)

  // Visible rows in render order: the keyboard model and the ARIA positions both read this list.
  // Rows of an agent's batch arrive with their playback step (lib/agent-playback).
  const hiddenRows = useSession((s) => s.hiddenRows)
  const all = treeModel(snap, { run, unseen })

  // An agent selected an item (selection.set on its id; the store selected its row): open the
  // folders above it, and bring it into view once drawn.
  const rowRequest = useUi((s) => s.rowRequest)
  const [handled, setHandled] = useState(0)
  if (rowRequest !== null && rowRequest.seq !== handled) {
    setHandled(rowRequest.seq)
    const parentOf = (id: string) => all.find((n) => n.id === id)?.parentId ?? null
    const above: string[] = []
    for (let p = parentOf(rowRequest.id); p !== null; p = parentOf(p)) above.push(p)
    if (above.some((id) => closed.has(id)))
      setClosed((c) => new Set([...c].filter((id) => !above.includes(id))))
  }

  const rows = visibleNodes(all, closed).filter((n) => !hiddenRows.has(n.id))
  // Several items selected together: what bulk Edit, Suppress and Delete act on, in tree order.
  const itemRows = new Map(all.flatMap((n) => (n.kind === "item" ? [[n.id, n] as const] : [])))
  const several = (id: string) => itemRows.has(id)
  const picked = selectedInOrder(
    treeSelection,
    all.map((n) => n.id),
  ).flatMap((id) => itemRows.get(id)?.item ?? [])
  const bulk = picked.length > 1 ? picked : null
  const inBulk = (n: TreeNode) => bulk !== null && isRowSelected(n.id)
  /** Faces of the selected items and sets, previewed on the part. */
  const facesOf = (sel: TreeSelection | null): FaceId[] =>
    all.flatMap((n) =>
      sel?.ids.has(n.id) === true && (n.kind === "item" || n.kind === "namedSet") ? n.faces : [],
    )
  const pos = positions(rows)
  const keyRows: TreeKeyRow[] = rows.map((n) => {
    const can = abilitiesOf(n)
    return {
      id: n.id,
      parentId: n.parentId,
      open: !closed.has(n.id),
      toggles: can.toggle,
      edits: can.edit,
      renames: can.rename,
      deletes: can.delete,
    }
  })
  const keys = useTreeKeyboard(
    keyRows,
    (id, action) => {
      const node = rows.find((n) => n.id === id)
      if (node) onAction(node, { type: action })
    },
    // Shift+arrows select the range from the anchor, as Shift+click does.
    (to) => {
      const node = rows.find((n) => n.id === to)
      if (node) onAction(node, { type: "select", how: "range" })
    },
  )

  // Scrolling the list is the DOM's, outside React: once per request, after its row is drawn.
  const list = useRef<HTMLUListElement>(null)
  useEffect(() => {
    if (rowRequest === null) return
    const row = list.current?.querySelector<HTMLElement>(
      `[data-row-id="${CSS.escape(rowRequest.id)}"]`,
    )
    const view = row?.closest<HTMLElement>("[data-tree-scroll]")
    if (!row || !view) return
    const v = view.getBoundingClientRect()
    const r = row.getBoundingClientRect()
    const behavior = revealBehavior(v, r)
    if (behavior !== null) view.scrollTo({ top: centredScrollTop(v, r, view.scrollTop), behavior })
  }, [rowRequest])

  const seen = markSeen
  const select = (id: string, faces: readonly FaceId[] = []) => {
    setSelected(id)
    setSelection(faces)
  }
  const isSelected = (n: TreeNode): boolean => {
    switch (n.kind) {
      case "part":
        return isRowSelected(n.id) || editor?.kind === "material"
      case "folder":
        return n.id === "mesh"
          ? isRowSelected(n.id) || editor?.kind === "mesh"
          : isRowSelected(n.id)
      case "item":
        return (
          isRowSelected(n.id) ||
          editedItem(editor) === n.id ||
          (editor?.kind === "items" && editor.ids.includes(n.id))
        )
      case "result":
        return plot === n.plot && !editor
      case "study":
      case "namedSet":
      case "body":
      case "connection":
        return isRowSelected(n.id)
      case "connector":
        return isRowSelected(n.id) || (editor?.kind === "connector" && editor.id === n.id)
    }
  }

  /** Every row action, from a click, a key or a menu, lands here. */
  function onAction(n: TreeNode, a: TreeAction) {
    switch (a.type) {
      case "toggle":
        setClosed((c) => {
          const next = new Set(c)
          if (!next.delete(n.id)) next.add(n.id)
          return next
        })
        return
      case "select":
        // Shift or ⌘ on an item: a range or a toggle of several (Penpot's layers).
        if (a.how !== undefined && a.how !== "only" && n.kind === "item") {
          const next = selectRow(
            treeSelection,
            rows.map((r) => r.id),
            n.id,
            a.how,
            several,
          )
          selectRows(next)
          setSelection(facesOf(next))
          return
        }
        if (n.kind === "result") {
          showPlot(n.plot)
          seen("results")
        } else if (n.kind === "folder") {
          // Fixtures and External Loads are only containers: clicking them selects nothing.
          if (n.id === "mesh" || n.id === "results") {
            select(n.id)
            seen(n.id)
          }
        } else if (
          n.kind === "item" ||
          n.kind === "namedSet" ||
          n.kind === "body" ||
          n.kind === "connection" ||
          n.kind === "connector"
        )
          select(n.id, n.faces)
        else select(n.id)
        return
      case "edit":
        if (n.kind === "study") openEditor({ kind: "study" })
        else if (n.kind === "part" || n.kind === "body") openEditor({ kind: "material" })
        else if (n.kind === "folder") openEditor({ kind: "mesh" })
        else if (n.kind === "connection")
          openEditor({ kind: "contact", interface: n.connection.interface })
        else if (n.kind === "connector") openEditor({ kind: "connector", id: n.id })
        else if (n.kind === "item" && bulk !== null && inBulk(n)) {
          const [first, second, ...rest] = bulk.map((i) => i.id)
          if (
            first !== undefined &&
            second !== undefined &&
            sharedFields(bulk).kind !== "different"
          )
            openEditor({ kind: "items", ids: [first, second, ...rest] })
        } else if (n.kind === "item") openEditor(itemEditor(n.item))
        else if (n.kind === "result") showPlot(n.plot)
        return
      case "rename":
        setRenaming(n.id)
        return
      case "renamed": {
        const end = a.end
        if (end.kind !== "cancel") {
          const name = end.name.trim()
          const label =
            n.kind === "item" ? n.item.label : n.kind === "connector" ? n.connector.label : null
          if (label !== null && name && name !== label)
            void exec({ cmd: "item.update", id: n.id, patch: { name } })
        }
        // Tab and Shift+Tab rename the next or previous row that can be, as a list editor does.
        const next =
          end.kind === "next" || end.kind === "prev" ? renameStep(keyRows, n.id, end.kind) : null
        setRenaming(next)
        if (next === null) keys.focus(n.id)
        else setSelected(next)
        return
      }
      case "delete": {
        // A connection set by someone goes back to its default.
        if (n.kind === "connection") {
          if (n.connection.item !== null) void exec({ cmd: "item.remove", id: n.connection.item })
          return
        }
        // A row of a selection of several deletes them all, as one change (one undo step).
        const command = bulk !== null && inBulk(n) ? bulkDelete(bulk.map((i) => i.id)) : null
        void exec(command ?? { cmd: "item.remove", id: n.id })
        if (command !== null) selectRows(null)
        return
      }
      case "suppress":
        // From the menu of a selection of several: all of them, as one change. The row's own
        // toggle suppresses that row only.
        if (a.several === true && bulk !== null) {
          const command = bulkSuppress(bulk, a.suppressed)
          if (command !== null) void exec(command)
        } else void exec({ cmd: "item.suppress", id: n.id, suppressed: a.suppressed })
        return
      case "addSupport":
        openEditor({ kind: "fixture", target: { new: a.kind } })
        return
      case "addLoad":
        openEditor({ kind: "load", target: { new: a.kind } })
        return
      case "addThermal":
        openEditor({ kind: "thermal", target: { new: a.kind } })
        return
      case "meshControl":
        openEditor({ kind: "refine", target: { new: "refine" } })
        return
      case "showMesh":
        showMesh(true)
        return
      case "createMesh": {
        const here = stillShown()
        void exec({ cmd: "mesh.generate" }).then((r) => {
          if (r.ok && here()) showMeshQuality(true)
        })
        return
      }
      case "hidePlot":
        hidePlot()
        return
      case "copyStudy":
        setOpen("copyStudy", true)
        return
      case "apply":
        void exec(a.command)
    }
  }

  const spec = (n: TreeNode): TreeRowSpec => {
    const { author, ...look } = looks(n)
    return {
      id: n.id,
      parentId: n.parentId,
      ...look,
      // The marker only on what the agent changed in its current turn (lib/agent-turn).
      agent: author && !isPerson(author) && turn.has(n.id) ? author : null,
      // An item's warning is a lost target, which blocks the run; the rest are notes.
      broken: n.kind === "item" && n.warn !== null,
      ...(n.kind === "item" ? { suppressed: n.item.suppressed } : {}),
      ...(n.kind === "connector" ? { suppressed: n.connector.suppressed } : {}),
      selected: isSelected(n),
      open: !closed.has(n.id),
      ...(n.kind === "folder" ? { status: n.status } : {}),
      ...(n.kind === "item" ||
      n.kind === "namedSet" ||
      n.kind === "body" ||
      n.kind === "connection" ||
      n.kind === "connector"
        ? { faces: n.faces }
        : {}),
      renaming: renaming === n.id,
      can: abilitiesOf(n),
      menu:
        bulk !== null && inBulk(n)
          ? bulkMenu(bulk, sharedFields(bulk).kind !== "different")
          : menuOf(n, {
              hasResults: snap.results !== null,
              hasMesh: snap.mesh.generated !== null,
              plot,
              connections: snap.connections,
              follow: snap.follow ?? null,
            }),
    }
  }

  return (
    <TreeFrame title="Study tree">
      {rows.length > 0 ? (
        <ul
          ref={list}
          role="tree"
          aria-label="Study tree"
          aria-multiselectable
          className="grid grid-cols-[minmax(0,1fr)] gap-px"
        >
          {rows.map((n) => (
            <TreeRow
              key={n.id}
              row={spec(n)}
              pos={pos.get(n.id) ?? { level: 1, posInSet: 1, setSize: 1 }}
              tabIndex={keys.activeId === n.id ? 0 : -1}
              rowRef={keys.register(n.id)}
              onKeyDown={keys.onKeyDown(n.id)}
              onFocus={keys.onFocus(n.id)}
              onAction={(a) => onAction(n, a)}
            />
          ))}
        </ul>
      ) : (
        <p className="px-1.5 py-1 text-xs text-dim">Open a part to start a study.</p>
      )}
    </TreeFrame>
  )
}

/* The left column's first panel: it keeps its rows while the legend below gives way (shrink-[400]),
 * and scrolls only once the legend is at its smallest. Its factor is 1, never a fraction: flexbox
 * gives the last item still shrinking only its factor's share of the overflow. */
function TreeFrame({ title, children }: { title: string; children?: ReactNode }) {
  // A compact window folds the tree on its own, so the part shows, and leaves the wide choice be.
  const compact = useCompact()
  const collapsed = useUi((s) => (compact ? !s.treeOpenCompact : s.treeCollapsed))
  const toggle = useUi((s) => s.toggle)
  return (
    <section
      aria-label="Study tree"
      data-side="left"
      // A fixed width (TREE_WIDTH): rows truncate to it, and the command bar centres beside it.
      style={{ width: TREE_WIDTH }}
      className="dock corner-smooth panel-enter flex min-h-0 shrink flex-col overflow-hidden rounded-xl"
    >
      <header className="flex h-10 shrink-0 items-center gap-1 pr-1.5 pl-3">
        <h2 className="min-w-0 flex-1 truncate font-medium">{title}</h2>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Show study tree" : "Hide study tree"}
          className="text-dim"
          onClick={() => toggle(compact ? "treeOpenCompact" : "treeCollapsed")}
        >
          <Icon name="chevron-down" size="md" className={collapsed ? "-rotate-90" : ""} />
        </Button>
      </header>
      {!collapsed ? (
        // A flex column, so the viewport (overflow: scroll, so min-height 0) shrinks to the frame
        // and scrolls instead of spilling past it.
        // Fades at whichever end hides rows, so a long tree never ends in a half-cut row.
        <div
          ref={fadeEdges}
          data-tree-scroll
          className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-1.5 ${FADE_EDGES}`}
        >
          {children}
        </div>
      ) : null}
    </section>
  )
}
