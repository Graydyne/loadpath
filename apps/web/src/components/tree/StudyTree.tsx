import { useState, type ReactNode } from "react"
import { RESULT_FIELD_PRESENTATION } from "@loadpath/viewport"
import {
  directionText,
  geometryName,
  LOAD_TITLE,
  loadsOf,
  refinementsOf,
  studyName,
  supportsOf,
  targetWarning,
  type ItemView,
  type LoadView,
  type SupportView,
} from "../../lib/study-view"
import { formatNumber, plural } from "../../lib/format"
import type { FaceId, RunStage } from "@loadpath/contracts"
import { rowStatus, type RunRow } from "../../lib/tree-status"
import type { StudySnapshot } from "../../protocol"
import { exec, useSession } from "../../state/session-store"
import { useUi, type Editor, type Plot } from "../../state/ui-store"
import {
  DisplacementIcon,
  FolderIcon,
  LOAD_ICON,
  MaterialIcon,
  MeshControlIcon,
  MeshIcon,
  NamedSetIcon,
  PartIcon,
  SafetyIcon,
  StudyIcon,
  SUPPORT_ICON,
  VonMisesIcon,
  type Icon,
} from "../icons"
import type { MenuEntry } from "@/components/common/menus"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Button } from "@/components/ui/button"
import { ChevronDown } from "lucide-react"
import { TreeRow, type TreePosition, type TreeRowSpec } from "./TreeRow"
import { useTreeKeyboard } from "./useTreeKeyboard"

const FACES = { one: "face", other: "faces" }
const remove = (id: string) => void exec({ cmd: "item.remove", id })

function supportSummary(s: SupportView) {
  return plural(s.faces.length, FACES)
}
function loadSummary(l: LoadView) {
  const c = l.command
  return [c.value, "direction" in c ? directionText(c.direction) : null].filter(Boolean).join(" · ")
}

const RESULT_ROWS: readonly { plot: Plot; icon: Icon }[] = [
  { plot: "vonMises", icon: VonMisesIcon },
  { plot: "displacement", icon: DisplacementIcon },
  { plot: "safetyFactor", icon: SafetyIcon },
]

/** aria-level/posinset/setsize from the flat, ordered row list. */
function positions(rows: readonly TreeRowSpec[]): Map<string, TreePosition> {
  const level = new Map<string, number>()
  const siblings = new Map<string | null, string[]>()
  for (const r of rows) {
    level.set(r.id, r.parentId === null ? 1 : (level.get(r.parentId) ?? 0) + 1)
    siblings.set(r.parentId, [...(siblings.get(r.parentId) ?? []), r.id])
  }
  return new Map(
    rows.map((r) => {
      const set = siblings.get(r.parentId) ?? []
      return [
        r.id,
        { level: level.get(r.id) ?? 1, posInSet: set.indexOf(r.id) + 1, setSize: set.length },
      ]
    }),
  )
}

export function StudyTree() {
  const snap = useSession((s) => s.snapshot)
  if (!snap) return <TreeFrame title="Study" />
  return <StudyTreeRows snap={snap} />
}

function StudyTreeRows({ snap }: { snap: StudySnapshot }) {
  const progressStage = useSession((s) => s.progress?.stage ?? null)
  const unseen = useUi((s) => s.unseenDone)
  const editor = useUi((s) => s.editor)
  const plot = useUi((s) => s.plot)
  const openEditor = useUi((s) => s.openEditor)
  const setUi = useUi((s) => s.set)
  const [closed, setClosed] = useState<Set<string>>(new Set())
  const [selected, setSelected] = useState<string | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)

  const toggle = (id: string) =>
    setClosed((c) => {
      const n = new Set(c)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const isOpen = (id: string) => !closed.has(id)
  const editing = (id: string) => (editor && "itemId" in editor ? editor.itemId === id : false)
  const seen = (row: RunRow) => {
    if (unseen.includes(row)) setUi({ unseenDone: unseen.filter((r) => r !== row) })
  }
  const select = (id: string, faces: readonly string[] = []) => {
    setSelected(id)
    setUi({ selection: faces as FaceId[] })
    if (id === "mesh" || id === "results") seen(id)
  }

  const itemMenu = (it: ItemView, edit: Editor): MenuEntry[] => [
    { label: "Edit", onSelect: () => openEditor(edit) },
    {
      label: it.suppressed ? "Unsuppress" : "Suppress",
      onSelect: () => void exec({ cmd: "item.suppress", id: it.id, suppressed: !it.suppressed }),
    },
    { label: "Rename", shortcut: "f2", onSelect: () => setRenaming(it.id) },
    {
      label: "Delete",
      shortcut: "delete",
      danger: true,
      separatorBefore: true,
      onSelect: () => remove(it.id),
    },
  ]

  // Supports, loads and mesh controls share edit, rename, delete and the row menu.
  const itemRow = (
    it: ItemView,
    parentId: string,
    icon: Icon,
    summary: ReactNode,
    edit: Editor,
    warn: string | null,
  ): TreeRowSpec => ({
    id: it.id,
    parentId,
    icon,
    label: it.label,
    summary,
    author: it.createdBy,
    dim: it.suppressed,
    // A lost or unconfirmed target blocks the run.
    ...(warn ? { warn, broken: true } : {}),
    faces: it.faces as readonly FaceId[],
    selected: selected === it.id || editing(it.id),
    onSelect: () => select(it.id, it.faces),
    onEdit: () => openEditor(edit),
    menu: itemMenu(it, edit),
    renaming: renaming === it.id,
    onRename: () => setRenaming(it.id),
    onRenamed: (name) => {
      setRenaming(null)
      keys.focus(it.id)
      const next = name.trim()
      if (next && next !== it.label)
        void exec({ cmd: "item.update", id: it.id, patch: { name: next } })
    },
    onDelete: () => remove(it.id),
  })

  const geo = snap.geometry.status === "loaded" ? snap.geometry : null
  const supports = supportsOf(snap)
  const loads = loadsOf(snap)
  const refinements = refinementsOf(snap)
  const activeSupports = supports.filter((s) => !s.suppressed)
  const activeLoads = loads.filter((s) => !s.suppressed)
  const stale = snap.results?.stale ?? false
  const runStage: RunStage | null =
    (progressStage as RunStage | null) ?? (snap.run.state === "busy" ? snap.run.stage : null)
  const userNames = snap.selections.map((sel) => ({
    name: sel.name,
    faces: [...new Set(sel.members.flatMap((m) => m.faces))],
    lost: sel.status === "lost",
    createdBy: sel.createdBy,
  }))
  const materialAuthor = snap.material?.createdBy ?? null

  // Visible rows in render order: the keyboard model and the ARIA positions both read this list.
  const rows: TreeRowSpec[] = []
  const add = (r: TreeRowSpec) => rows.push(r)
  if (geo) {
    add({
      id: "study",
      parentId: null,
      icon: StudyIcon,
      label: `${studyName(snap)} (-Default-)`,
      open: isOpen("study"),
      onToggle: () => toggle("study"),
      onEdit: () => openEditor({ kind: "study" }),
      onSelect: () => select("study"),
      selected: selected === "study",
    })
  }
  if (geo && isOpen("study")) {
    add({
      id: "part",
      parentId: "study",
      icon: PartIcon,
      label: (
        <>
          {geometryName(snap)}{" "}
          <span className="text-dim">(-{snap.material?.name ?? "no material"}-)</span>
        </>
      ),
      ...(snap.material
        ? materialAuthor
          ? { author: materialAuthor }
          : {}
        : { warn: "No material assigned" }),
      open: isOpen("part"),
      ...(userNames.length > 0 ? { onToggle: () => toggle("part") } : {}),
      onSelect: () => select("part"),
      onEdit: () => openEditor({ kind: "material" }),
      selected: selected === "part" || editor?.kind === "material",
      menu: [
        {
          label: "Apply/Edit Material",
          icon: <MaterialIcon size={14} />,
          onSelect: () => openEditor({ kind: "material" }),
        },
      ],
    })
    if (isOpen("part"))
      for (const n of userNames)
        add({
          id: `name-${n.name}`,
          parentId: "part",
          icon: NamedSetIcon,
          label: <span className="num text-xs">{n.name}</span>,
          summary: plural(n.faces.length, FACES),
          faces: n.faces as FaceId[],
          ...(n.createdBy ? { author: n.createdBy } : {}),
          ...(n.lost ? { warn: "Lost its faces after the part changed." } : {}),
          onSelect: () => select(`name-${n.name}`, n.faces),
          selected: selected === `name-${n.name}`,
        })
    add({
      id: "fixtures",
      parentId: "study",
      icon: FolderIcon,
      label: "Fixtures",
      ...(activeSupports.length === 0 ? { warn: "Nothing holds the part. Add a fixture." } : {}),
      open: isOpen("fixtures"),
      onToggle: () => toggle("fixtures"),
      menu: [
        {
          label: "Fixed Geometry…",
          onSelect: () => openEditor({ kind: "fixture", preset: "fixed" }),
        },
        {
          label: "Roller/Slider…",
          onSelect: () => openEditor({ kind: "fixture", preset: "sliding" }),
        },
        {
          label: "Fixed Hinge…",
          onSelect: () => openEditor({ kind: "fixture", preset: "pinned" }),
        },
      ],
    })
    if (isOpen("fixtures"))
      for (const s of supports)
        add(
          itemRow(
            s,
            "fixtures",
            SUPPORT_ICON[s.command.kind],
            supportSummary(s),
            { kind: "fixture", itemId: s.id },
            targetWarning(s),
          ),
        )
    add({
      id: "loads",
      parentId: "study",
      icon: FolderIcon,
      label: "External Loads",
      ...(activeLoads.length === 0 ? { warn: "No loads yet. Add an external load." } : {}),
      open: isOpen("loads"),
      onToggle: () => toggle("loads"),
      menu: (["force", "pressure", "gravity", "bearing", "remote"] as const).map((k) => ({
        label: `${LOAD_TITLE[k]}…`,
        onSelect: () => openEditor({ kind: "load", preset: k }),
      })),
    })
    if (isOpen("loads"))
      for (const l of loads)
        add(
          itemRow(
            l,
            "loads",
            LOAD_ICON[l.command.kind],
            loadSummary(l),
            { kind: "load", itemId: l.id },
            targetWarning(l),
          ),
        )
    add({
      id: "mesh",
      parentId: "study",
      icon: MeshIcon,
      label: "Mesh",
      status: rowStatus("mesh", runStage, unseen),
      summary:
        snap.mesh.lastGlobalSize !== null
          ? `${snap.mesh.size === "auto" ? "auto · " : ""}${formatNumber(snap.mesh.lastGlobalSize, 2)} mm`
          : snap.mesh.size,
      ...(refinements.length > 0 ? { onToggle: () => toggle("mesh") } : {}),
      open: isOpen("mesh"),
      selected: selected === "mesh" || editor?.kind === "mesh",
      onSelect: () => select("mesh"),
      onEdit: () => openEditor({ kind: "mesh" }),
      menu: [
        { label: "Mesh settings…", onSelect: () => openEditor({ kind: "mesh" }) },
        { label: "Apply Mesh Control…", onSelect: () => openEditor({ kind: "refine" }) },
        {
          label: "Show Mesh",
          onSelect: () => setUi({ meshView: true, plot: plot ?? "vonMises" }),
          disabled: !snap.results,
        },
      ],
    })
    if (isOpen("mesh"))
      for (const r of refinements)
        add(
          itemRow(
            r,
            "mesh",
            MeshControlIcon,
            r.command.size,
            { kind: "refine", itemId: r.id },
            targetWarning(r),
          ),
        )
    // Folders appear once they have content (DESIGN.md): Results after the first run.
    if (snap.results)
      add({
        id: "results",
        parentId: "study",
        icon: FolderIcon,
        label: "Results",
        status: rowStatus("results", runStage, unseen),
        onSelect: () => select("results"),
        selected: selected === "results",
        onToggle: () => toggle("results"),
        open: isOpen("results"),
      })
    if (snap.results && isOpen("results"))
      for (const r of RESULT_ROWS)
        add({
          id: r.plot,
          parentId: "results",
          icon: r.icon,
          label: RESULT_FIELD_PRESENTATION[r.plot].plot,
          ...(stale ? { warn: "Out of date: the setup changed after this run." } : {}),
          selected: plot === r.plot && !editor,
          onSelect: () => {
            setUi({ plot: r.plot, editor: null })
            seen("results")
          },
          onEdit: () => setUi({ plot: r.plot, editor: null }),
          menu: [
            { label: "Show", onSelect: () => setUi({ plot: r.plot, editor: null }) },
            { label: "Hide", onSelect: () => setUi({ plot: null }) },
          ],
        })
  }

  const keys = useTreeKeyboard(
    rows.map((r) => ({
      id: r.id,
      parentId: r.parentId,
      ...(r.open !== undefined ? { open: r.open } : {}),
      toggles: r.onToggle !== undefined,
      edits: r.onEdit !== undefined,
      renames: r.onRename !== undefined,
      deletes: r.onDelete !== undefined,
      handlers: {
        onToggle: r.onToggle,
        onEdit: r.onEdit,
        onRename: r.onRename,
        onDelete: r.onDelete,
      },
    })),
  )
  const pos = positions(rows)

  return (
    <TreeFrame title="Study tree">
      {geo ? (
        <ul role="tree" aria-label="Study tree" className="grid grid-cols-[minmax(0,1fr)] gap-px">
          {rows.map((r) => (
            <TreeRow
              key={r.id}
              row={r}
              pos={pos.get(r.id) ?? { level: 1, posInSet: 1, setSize: 1 }}
              tabIndex={keys.activeId === r.id ? 0 : -1}
              rowRef={keys.register(r.id)}
              onKeyDown={keys.onKeyDown(r.id)}
              onFocus={keys.onFocus(r.id)}
            />
          ))}
        </ul>
      ) : (
        <p className="px-1.5 py-1 text-xs text-dim">Open a part to start a study.</p>
      )}
    </TreeFrame>
  )
}

function TreeFrame({ title, children }: { title: string; children?: ReactNode }) {
  const collapsed = useUi((s) => s.treeCollapsed)
  const setUi = useUi((s) => s.set)
  return (
    <section
      aria-label="Study tree"
      data-side="left"
      className="dock corner-smooth panel-enter flex min-h-0 w-fit max-w-[300px] min-w-[220px] shrink flex-col overflow-hidden rounded-xl"
    >
      <header className="flex h-10 shrink-0 items-center gap-1 pr-1.5 pl-3">
        <h2 className="min-w-0 flex-1 truncate font-medium">{title}</h2>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Show study tree" : "Hide study tree"}
          className="text-dim"
          onClick={() => setUi({ treeCollapsed: !collapsed })}
        >
          <ChevronDown className={collapsed ? "-rotate-90" : ""} />
        </Button>
      </header>
      {!collapsed ? (
        // A flex column, so the viewport (overflow: scroll, so min-height 0) shrinks to the frame
        // and scrolls instead of spilling past it.
        <ScrollArea className="flex min-h-0 flex-1 flex-col">
          <div className="px-1.5 pb-1.5">{children}</div>
        </ScrollArea>
      ) : null}
    </section>
  )
}

export type { StudySnapshot }
