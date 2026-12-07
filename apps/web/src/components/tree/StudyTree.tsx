import { useState, type ReactNode } from "react"
import { RESULT_FIELD_PRESENTATION, plotName } from "@loadpath/viewport"
import type { Author, FaceId } from "@loadpath/contracts"
import { LOAD_UI, SUPPORT_UI } from "../../lib/item-kinds"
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
import { exec, jobOf, useSession } from "../../state/session-store"
import { editedItem, editorOf, type Editor } from "../../state/editor"
import { type Plot, useUi } from "../../state/ui-store"
import { Icon, type IconName } from "../icon"
import { FADE_EDGES, fadeEdges } from "@/lib/fade-edges"
import { TREE_WIDTH } from "@/lib/panels"
import { Button } from "@/components/ui/button"
import { TreeRow, type TreeRowSpec } from "./TreeRow"
import { useTreeKeyboard } from "./useTreeKeyboard"

const PLOT_ICON: { readonly [P in Plot]: IconName } = {
  vonMises: "stress",
  displacement: "displacement",
  safetyFactor: "safety-factor",
  error: "mesh-control",
  principalMax: "stress",
  principalMin: "stress",
}

const itemIcon = (v: ItemView): IconName =>
  v.kind === "support"
    ? SUPPORT_UI[v.command.kind].icon
    : v.kind === "load"
      ? LOAD_UI[v.command.kind].icon
      : "mesh-control"

const itemEditor = (v: ItemView): Editor =>
  v.kind === "support"
    ? { kind: "fixture", target: { edit: v.id } }
    : v.kind === "load"
      ? { kind: "load", target: { edit: v.id } }
      : { kind: "refine", target: { edit: v.id } }

/** How a node looks: its icon, label, full name and secondary text. */
function looks(n: TreeNode): Pick<TreeRowSpec, "icon" | "label" | "name" | "summary" | "warn"> & {
  readonly author?: Author | null
} {
  switch (n.kind) {
    case "study":
      return { icon: "study", label: n.name, name: `${n.name} (-Default-)` }
    case "part": {
      const material = n.material ?? "No material"
      return {
        icon: "part",
        label: n.file,
        name: `${n.file} (${material}${n.params ? `; ${n.params}` : ""})`,
        summary: material,
        author: n.author,
        warn: n.warn,
      }
    }
    case "namedSet":
      return {
        icon: "named-set",
        label: n.name,
        name: n.name,
        summary: n.summary,
        author: n.author,
        warn: n.warn,
      }
    case "folder":
      return {
        icon: n.id === "mesh" ? "mesh" : "folder",
        label: FOLDER_TITLE[n.id],
        name: FOLDER_TITLE[n.id],
        summary: n.summary,
        warn: n.warn,
      }
    case "item":
      return {
        icon: itemIcon(n.item),
        label: n.item.label,
        name: n.item.label,
        summary: n.summary,
        author: n.item.createdBy,
        warn: n.warn,
      }
    case "result": {
      const { name, note } = RESULT_FIELD_PRESENTATION[n.plot].plot
      return {
        icon: PLOT_ICON[n.plot],
        label: name,
        name: plotName(n.plot),
        summary: note,
        warn: n.warn,
      }
    }
  }
}

const FOLDER_TITLE = {
  fixtures: "Fixtures",
  loads: "External Loads",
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
  const [selected, setSelected] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)

  // Visible rows in render order: the keyboard model and the ARIA positions both read this list.
  // Rows of an agent's batch arrive with their playback step (lib/agent-playback).
  const hiddenRows = useSession((s) => s.hiddenRows)
  const rows = visibleNodes(treeModel(snap, { run, unseen }), closed).filter(
    (n) => !hiddenRows.has(n.id),
  )
  const pos = positions(rows)
  const keys = useTreeKeyboard(
    rows.map((n) => {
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
    }),
    (id, action) => {
      const node = rows.find((n) => n.id === id)
      if (node) onAction(node, { type: action })
    },
  )

  const seen = markSeen
  const select = (id: string, faces: readonly FaceId[] = []) => {
    setSelected(id)
    setSelection(faces)
  }
  const isSelected = (n: TreeNode): boolean => {
    switch (n.kind) {
      case "part":
        return selected === n.id || editor?.kind === "material"
      case "folder":
        return n.id === "mesh" ? selected === n.id || editor?.kind === "mesh" : selected === n.id
      case "item":
        return selected === n.id || editedItem(editor) === n.id
      case "result":
        return plot === n.plot && !editor
      default:
        return selected === n.id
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
        if (n.kind === "result") {
          showPlot(n.plot)
          seen("results")
        } else if (n.kind === "folder") {
          // Fixtures and External Loads are only containers: clicking them selects nothing.
          if (n.id === "mesh" || n.id === "results") {
            select(n.id)
            seen(n.id)
          }
        } else if (n.kind === "item" || n.kind === "namedSet") select(n.id, n.faces)
        else select(n.id)
        return
      case "edit":
        if (n.kind === "study") openEditor({ kind: "study" })
        else if (n.kind === "part") openEditor({ kind: "material" })
        else if (n.kind === "folder") openEditor({ kind: "mesh" })
        else if (n.kind === "item") openEditor(itemEditor(n.item))
        else if (n.kind === "result") showPlot(n.plot)
        return
      case "rename":
        setRenaming(n.id)
        return
      case "renamed": {
        setRenaming(null)
        keys.focus(n.id)
        const name = a.name.trim()
        if (n.kind === "item" && name && name !== n.item.label)
          void exec({ cmd: "item.update", id: n.id, patch: { name } })
        return
      }
      case "delete":
        void exec({ cmd: "item.remove", id: n.id })
        return
      case "suppress":
        void exec({ cmd: "item.suppress", id: n.id, suppressed: a.suppressed })
        return
      case "addSupport":
        openEditor({ kind: "fixture", target: { new: a.kind } })
        return
      case "addLoad":
        openEditor({ kind: "load", target: { new: a.kind } })
        return
      case "meshControl":
        openEditor({ kind: "refine", target: { new: "refine" } })
        return
      case "showMesh":
        showMesh(true)
        return
      case "createMesh":
        void exec({ cmd: "mesh.generate" }).then((r) => {
          if (r.ok) showMeshQuality(true)
        })
        return
      case "hidePlot":
        hidePlot()
        return
      case "copyStudy":
        setOpen("copyStudy", true)
    }
  }

  const spec = (n: TreeNode): TreeRowSpec => {
    const { author, ...look } = looks(n)
    return {
      id: n.id,
      parentId: n.parentId,
      ...look,
      // The marker only on what the agent changed in its current turn (lib/agent-turn).
      agent: author?.kind === "agent" && turn.has(n.id) ? author : null,
      // An item's warning is a lost target, which blocks the run; the rest are notes.
      broken: n.kind === "item" && n.warn !== null,
      dim: n.kind === "item" && n.item.suppressed,
      selected: isSelected(n),
      open: !closed.has(n.id),
      ...(n.kind === "folder" ? { status: n.status } : {}),
      ...(n.kind === "item" || n.kind === "namedSet" ? { faces: n.faces } : {}),
      renaming: renaming === n.id,
      can: abilitiesOf(n),
      menu: menuOf(n, {
        hasResults: snap.results !== null,
        hasMesh: snap.mesh.generated !== null,
        plot,
      }),
    }
  }

  return (
    <TreeFrame title="Study tree">
      {rows.length > 0 ? (
        <ul role="tree" aria-label="Study tree" className="grid grid-cols-[minmax(0,1fr)] gap-px">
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

/* The left column's first panel: it keeps its rows while the legend below gives way (shrink-[8]),
 * and scrolls only once the legend is at its smallest. */
function TreeFrame({ title, children }: { title: string; children?: ReactNode }) {
  const collapsed = useUi((s) => s.treeCollapsed)
  const toggle = useUi((s) => s.toggle)
  return (
    <section
      aria-label="Study tree"
      data-side="left"
      // A fixed width (TREE_WIDTH): rows truncate to it, and the command bar centres beside it.
      style={{ width: TREE_WIDTH }}
      className="dock corner-smooth panel-enter flex min-h-0 shrink-[0.02] flex-col overflow-hidden rounded-xl"
    >
      <header className="flex h-10 shrink-0 items-center gap-1 pr-1.5 pl-3">
        <h2 className="min-w-0 flex-1 truncate font-medium">{title}</h2>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Show study tree" : "Hide study tree"}
          className="text-dim"
          onClick={() => toggle("treeCollapsed")}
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
          className={`min-h-0 flex-1 overflow-y-auto overscroll-contain px-1.5 pb-1.5 ${FADE_EDGES}`}
        >
          {children}
        </div>
      ) : null}
    </section>
  )
}

export type { StudySnapshot }
