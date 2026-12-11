import type { SelectGesture } from "./tree-selection"
import type { RenameEnd } from "../components/tree/tree-keys"
import { STALE_CHANGED } from "@loadpath/study"
import type {
  Author,
  FaceId,
  LoadKind,
  CommandJson,
  RunStage,
  SupportKind,
  ThermalKind,
} from "@loadpath/contracts"
import { type FollowState, formatNumber, lengthText, plural } from "@loadpath/contracts"
import type { StudySnapshot } from "../protocol"
import { confirmAll, connectionChoices, connectionLabel, type ConnectionView } from "./connections"
import type { IconName } from "../components/icon"
import { LOAD_KIND_UI, SUPPORT_KIND_UI, THERMAL_KIND_UI, THERMAL_UI } from "./item-kinds"
import { resultPlots } from "./analysis-kinds"
import { ANALYSIS_KIND } from "@loadpath/study"
import type { ResultField as Plot } from "@loadpath/contracts"
import { problemsAt, problemsOf } from "./problems"
import { type ConnectorView, connectorFaces, connectorsOf } from "./kinds/connectors"
import {
  directionText,
  geometryPart,
  itemView,
  studyName,
  targetWarning,
  type ItemView,
} from "./study-view"
import { bodyName } from "./material-target"
import { rowStatus, type RowStatus, type RunRow } from "./tree-status"

/*
 * The study tree as data: every row in SolidWorks order, with what it shows and nothing it does.
 * StudyTree renders it and handles a row's actions in one place; what a row can do follows from
 * its kind (`abilitiesOf`, `menuOf`).
 */

type FolderId =
  "connections" | "connectors" | "fixtures" | "loads" | "thermals" | "mesh" | "results"

export type TreeNode =
  | { readonly kind: "study"; readonly id: "study"; readonly parentId: null; readonly name: string }
  | {
      readonly kind: "part"
      readonly id: "part"
      readonly parentId: "study"
      readonly file: string
      /** The parameters a CAD link made the part with ("t 6, fillet 5"), for hover. */
      readonly params: string | null
      /** "180 mm across, file in mm", for hover; null without a loaded part. */
      readonly size: string | null
      readonly material: string | null
      readonly author: Author | null
      readonly warn: string | null
      /** Named sets hang under the part. */
      readonly expandable: boolean
    }
  | {
      /** A body of an assembly, under the part, with its material in one line. */
      readonly kind: "body"
      readonly id: `body-${string}`
      readonly parentId: "part"
      /** "Steel strip": its CAD name or its words, never its handle. */
      readonly name: string
      readonly material: string | null
      readonly faces: readonly FaceId[]
      readonly warn: string | null
    }
  | {
      readonly kind: "namedSet"
      readonly id: `name-${string}`
      readonly parentId: "part"
      readonly name: string
      readonly faces: readonly FaceId[]
      readonly summary: string
      readonly author: Author | null
      readonly warn: string | null
    }
  | {
      readonly kind: "folder"
      readonly id: FolderId
      readonly parentId: "study"
      readonly warn: string | null
      readonly status: RowStatus
      readonly summary: string | null
      readonly expandable: boolean
    }
  | {
      /** Where two bodies meet, in words: what solves there, or what is proposed. */
      readonly kind: "connection"
      readonly id: `connection-${string}`
      readonly parentId: "connections"
      readonly connection: ConnectionView
      readonly label: string
      readonly faces: readonly FaceId[]
      /** Unconfirmed: the run is refused until someone says how the pair meets. */
      readonly warn: string | null
    }
  | {
      /** A spring, rigid link or bolt, under Connectors. */
      readonly kind: "connector"
      readonly id: string
      readonly parentId: "connectors"
      readonly connector: ConnectorView
      readonly faces: readonly FaceId[]
      /** A connector that cannot run (lost faces, holes that do not line up). */
      readonly warn: string | null
    }
  | {
      readonly kind: "item"
      readonly id: string
      readonly parentId: "fixtures" | "loads" | "thermals" | "mesh"
      readonly item: ItemView
      readonly faces: readonly FaceId[]
      readonly summary: string
      /** A lost or unconfirmed target: it blocks the run. */
      readonly warn: string | null
    }
  | {
      readonly kind: "result"
      readonly id: Plot
      readonly parentId: "results"
      readonly plot: Plot
      readonly warn: string | null
    }

export interface TreeRunState {
  /** The stage a running job is in, or null when nothing runs. */
  readonly run: RunStage | null
  /** Rows whose run work finished and that have not been looked at. */
  readonly unseen: readonly RunRow[]
}

const FACES = { one: "face", other: "faces" }
const PARENT = { support: "fixtures", load: "loads", refine: "mesh", thermal: "thermals" } as const

/** Each tree item kind's one-line summary, keyed by the kind (a table, not a switch). */
const ITEM_SUMMARY: {
  readonly [K in ItemView["kind"]]: (v: Extract<ItemView, { readonly kind: K }>) => string
} = {
  support: (v) => plural(v.faces.length, FACES),
  load: (v) => {
    const c = v.command
    return [c.value, "direction" in c ? directionText(c.direction) : null]
      .filter(Boolean)
      .join(" · ")
  },
  refine: (v) => v.command.size,
  thermal: (v) => {
    // Its values in the order its panel lists them: "10 W/(m^2*K) · 20 °C".
    const c: Readonly<Record<string, unknown>> = v.command
    return THERMAL_UI[v.command.kind].fields
      .flatMap((f) => (c[f.key] === undefined ? [] : [String(c[f.key])]))
      .join(" · ")
  },
}

function itemSummary<K extends ItemView["kind"]>(
  v: Extract<ItemView, { readonly kind: K }> & { readonly kind: K },
): string {
  const summary: (view: Extract<ItemView, { readonly kind: K }>) => string = ITEM_SUMMARY[v.kind]
  return summary(v)
}

/**
 * The part's size and the length unit its file declares, "180 mm across, file in mm", so a part
 * read a thousand times too large shows at a glance (spec 51 G2).
 */
export function partSizeWords(g: StudySnapshot["geometry"]): string | null {
  if (g.status !== "loaded") return null
  const mm = Math.hypot(...g.bbox.max.map((hi, i) => hi - (g.bbox.min[i] ?? 0)))
  const size = lengthText(mm)
  const file =
    g.declaredUnit === undefined
      ? null
      : g.declaredUnit === null
        ? "file names no unit"
        : g.declaredUnit === "other"
          ? "file in another unit"
          : `file in ${g.declaredUnit}`
  const read = g.readAs === undefined ? null : `read as ${g.readAs}`
  return [`${size} across`, file, read].filter((w) => w !== null).join(", ")
}

const itemNode = (v: ItemView): TreeNode => ({
  kind: "item",
  id: v.id,
  parentId: PARENT[v.kind],
  item: v,
  faces: v.faces as readonly FaceId[],
  summary: itemSummary(v),
  warn: targetWarning(v),
})

/** Every row of the tree, parents before children, in SolidWorks order. Empty without a part. */
export function treeModel(snap: StudySnapshot, { run, unseen }: TreeRunState): TreeNode[] {
  const part = geometryPart(snap)
  if (snap.geometry.status !== "loaded" || part === null) return []
  const items = snap.items.flatMap((i) => itemView(i) ?? [])
  const ofKind = (k: ItemView["kind"]) => items.filter((v) => v.kind === k).map(itemNode)
  const named: TreeNode[] = snap.selections.map((sel) => {
    // The snapshot types face ids as plain strings; they are the part's face ids.
    const faces = [...new Set(sel.members.flatMap((m) => m.faces))] as FaceId[]
    return {
      kind: "namedSet",
      id: `name-${sel.name}`,
      parentId: "part",
      name: sel.name,
      faces,
      summary: plural(faces.length, FACES),
      author: sel.createdBy,
      warn: sel.status === "lost" ? "Lost its faces after the part changed." : null,
    }
  })
  const g = snap.geometry
  // An assembly's bodies, each with its material ("Steel strip · Steel"); none for one part.
  const bodies: TreeNode[] =
    g.bodies.length < 2
      ? []
      : g.bodies.map((b) => ({
          kind: "body",
          id: `body-${b.handle}`,
          parentId: "part",
          name: bodyName(b.words),
          material: b.material?.name ?? null,
          faces: b.faces as FaceId[],
          warn: b.material === null ? "Has no material." : null,
        }))
  // How the bodies meet, one row per pair; the folder shows once import found any.
  const connections: TreeNode[] = snap.connections.map((c) => ({
    kind: "connection",
    id: `connection-${c.interface}`,
    parentId: "connections",
    connection: c,
    label: connectionLabel(c),
    faces: [...c.faces[0], ...c.faces[1]] as FaceId[],
    warn: c.status === "unconfirmed" ? c.reason : null,
  }))
  // Springs, rigid links and bolts, after Connections; the folder shows once there is one.
  const connectors: TreeNode[] = connectorsOf(snap).map((v) => ({
    kind: "connector",
    id: v.id,
    parentId: "connectors",
    connector: v,
    faces: connectorFaces(v),
    warn: problemsOf(snap, v.id),
  }))
  const refinements = ofKind("refine")
  const folder = (
    id: FolderId,
    more: { status?: RowStatus; summary?: string; expandable?: boolean } = {},
  ): TreeNode => ({
    kind: "folder",
    id,
    parentId: "study",
    warn:
      id === "fixtures" || id === "loads" || id === "thermals" || id === "connections"
        ? problemsAt(snap, id)
        : null,
    status: more.status ?? "idle",
    summary: more.summary ?? null,
    expandable: more.expandable ?? true,
  })
  const uses = ANALYSIS_KIND[snap.analysis.type].items
  /** A folder and its items, unless the type uses its kind no more than `hideAt` and it is empty. */
  const shown = (
    id: "fixtures" | "loads" | "thermals",
    kind: "support" | "load" | "thermal",
    hideAt: "ignored" | "used",
  ): TreeNode[] => {
    const rows = ofKind(kind)
    const use = uses[kind]
    const hidden = rows.length === 0 && (use === "ignored" || (hideAt === "used" && use === "used"))
    return hidden ? [] : [folder(id), ...rows]
  }
  const mesh = snap.mesh
  const results: TreeNode[] =
    snap.results === null
      ? []
      : [
          folder("results", { status: rowStatus("results", run, unseen) }),
          // A fatigue run draws damage only when it judged a required life; a run with
          // plasticity adds its plastic strain plot (Strain1).
          ...[
            ...resultPlots(snap.results.summary.analysis).filter(
              (plot) => plot !== "damage" || Boolean(snap.results?.fields?.damage),
            ),
            ...(snap.results.fields?.plasticStrain === undefined ? [] : ["plasticStrain" as const]),
          ].map((plot): TreeNode => ({
            kind: "result",
            id: plot,
            parentId: "results",
            plot,
            warn: snap.results?.stale ? `Out of date. ${STALE_CHANGED}` : null,
          })),
        ]
  return [
    { kind: "study", id: "study", parentId: null, name: studyName(snap) },
    {
      kind: "part",
      id: "part",
      parentId: "study",
      file: part.name,
      params: part.params,
      size: partSizeWords(snap.geometry),
      material: snap.material?.name ?? null,
      author: snap.material?.createdBy ?? null,
      warn: problemsAt(snap, "part"),
      expandable: named.length + bodies.length > 0,
    },
    ...bodies,
    ...named,
    ...(connections.length === 0 ? [] : [folder("connections"), ...connections]),
    ...(connectors.length === 0 ? [] : [folder("connectors"), ...connectors]),
    // A folder the study's type leaves out shows only while it holds items (a thermal study has
    // no fixtures; a static one keeps thermal loads it does not use). Thermal Loads shows where
    // the type needs it, so its missing-heat warning has a row.
    ...shown("fixtures", "support", "ignored"),
    ...shown("loads", "load", "ignored"),
    ...shown("thermals", "thermal", "used"),
    folder("mesh", {
      status: rowStatus("mesh", run, unseen),
      summary:
        mesh.lastGlobalSize !== null
          ? `${mesh.size === "auto" ? "auto · " : ""}${formatNumber(mesh.lastGlobalSize, 2)} mm`
          : mesh.size,
      expandable: refinements.length > 0,
    }),
    ...refinements,
    // Folders appear once they have content (DESIGN.md): Results after the first run.
    ...results,
  ]
}

/** The rows on screen: those whose every ancestor is open. */
export function visibleNodes(nodes: readonly TreeNode[], closed: ReadonlySet<string>): TreeNode[] {
  const hidden = new Set<string>()
  return nodes.filter((n) => {
    if (n.parentId !== null && (hidden.has(n.parentId) || closed.has(n.parentId))) {
      hidden.add(n.id)
      return false
    }
    return true
  })
}

/** Position in the tree for assistive tech; levels are 1-based. */
export interface TreePosition {
  readonly level: number
  readonly posInSet: number
  readonly setSize: number
}

/** aria-level/posinset/setsize from the flat, ordered row list. */
export function positions(rows: readonly TreeNode[]): Map<string, TreePosition> {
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

/** What a row does when the user acts on it: one union for clicks, keys and menus. */
export type TreeAction =
  /** A click or Shift+arrow: this row only, or with Shift or ⌘ a range or a toggle of several. */
  | { readonly type: "select"; readonly how?: SelectGesture }
  | { readonly type: "edit" }
  | { readonly type: "toggle" }
  | { readonly type: "rename" }
  /** An inline rename ended: kept, cancelled, or kept and moved to the next or previous row. */
  | { readonly type: "renamed"; readonly end: RenameEnd }
  | { readonly type: "delete" }
  /** `several`: the menu of a selection of several items, which suppresses them all. */
  | { readonly type: "suppress"; readonly suppressed: boolean; readonly several?: true }
  | { readonly type: "addSupport"; readonly kind: SupportKind }
  | { readonly type: "addLoad"; readonly kind: LoadKind }
  | { readonly type: "addThermal"; readonly kind: ThermalKind }
  | { readonly type: "meshControl" }
  | { readonly type: "showMesh" }
  | { readonly type: "createMesh" }
  | { readonly type: "hidePlot" }
  | { readonly type: "copyStudy" }
  /** Send a setup command as it is: confirm a proposed connection, or change its kind. */
  | { readonly type: "apply"; readonly command: CommandJson }

/** The keyboard's verbs on a row (Enter, F2, Delete, arrows), by kind. */
export interface Abilities {
  readonly toggle: boolean
  readonly edit: boolean
  readonly rename: boolean
  readonly delete: boolean
}

const NONE: Abilities = { toggle: false, edit: false, rename: false, delete: false }

export function abilitiesOf(n: TreeNode): Abilities {
  switch (n.kind) {
    case "study":
      return { ...NONE, toggle: true, edit: true }
    case "part":
      return { ...NONE, toggle: n.expandable, edit: true }
    case "namedSet":
      return NONE
    case "body":
      return { ...NONE, edit: true }
    case "connection":
      return { ...NONE, edit: true, delete: n.connection.item !== null }
    case "folder":
      return { ...NONE, toggle: n.expandable, edit: n.id === "mesh" }
    case "item":
    case "connector":
      return { toggle: false, edit: true, rename: true, delete: true }
    case "result":
      return { ...NONE, edit: true }
  }
}

/** One entry of a row's menu: what it says and the action it sends. */
export interface TreeMenuItem {
  readonly label: string
  readonly action: TreeAction
  readonly icon: IconName
  readonly shortcut?: string
  readonly danger?: boolean
  readonly separatorBefore?: boolean
  readonly disabled?: boolean
  /** A switch: shows a check while on. */
  readonly checked?: boolean
}

const MATERIAL_ENTRY: TreeMenuItem = {
  label: "Apply/Edit Material",
  icon: "material",
  action: { type: "edit" },
}

/** A connection's menu: confirm what is proposed, change the kind, or go back to the default. */
const connectionMenu = (c: ConnectionView): readonly TreeMenuItem[] =>
  connectionChoices(c).map((choice, i) => ({
    label: choice.label,
    icon: choice.command.cmd === "item.remove" ? "circle-x" : "check",
    action: { type: "apply", command: choice.command },
    ...(i > 0 && choice.command.cmd === "item.remove" ? { separatorBefore: true } : {}),
  }))

/** The Connections folder's menu: every proposal confirmed at once. */
const confirmAllMenu = (connections: readonly ConnectionView[]): readonly TreeMenuItem[] => {
  const command = confirmAll(connections)
  return command === null
    ? []
    : [{ label: "Confirm all proposed", icon: "check", action: { type: "apply", command } }]
}

/**
 * A row's ⋯ and right-click menu, by kind. A run's results or a mesh made on its own (`hasMesh`)
 * enable Show mesh; `plot` is the plot on screen, so a result row offers Show or Hide, never both.
 */
export function menuOf(
  n: TreeNode,
  {
    hasResults,
    hasMesh,
    plot,
    connections,
    follow,
  }: {
    readonly hasResults: boolean
    readonly hasMesh: boolean
    readonly plot: Plot | null
    readonly connections: readonly ConnectionView[]
    /** Whether the part's file is watched; null when there is nothing to watch. */
    readonly follow: FollowState | null
  },
): readonly TreeMenuItem[] {
  switch (n.kind) {
    case "study":
      return [{ label: "Copy study…", icon: "copy", action: { type: "copyStudy" } }]
    case "namedSet":
      return []
    case "connection":
      return connectionMenu(n.connection)
    case "body":
      return [MATERIAL_ENTRY]
    case "part":
      // Re-running on a new export is a setting of the part's file, so it lives on its row.
      return follow === null || follow.watching === null
        ? [MATERIAL_ENTRY]
        : [
            MATERIAL_ENTRY,
            {
              label: "Re-run when the file changes",
              icon: "refresh-cw",
              checked: follow.autoRerun,
              separatorBefore: true,
              action: {
                type: "apply",
                command: { cmd: "study.follow", autoRerun: !follow.autoRerun },
              },
            },
          ]
    case "item":
    case "connector": {
      const suppressed = n.kind === "item" ? n.item.suppressed : n.connector.suppressed
      return [
        { label: "Edit", icon: "square-dashed-mouse-pointer", action: { type: "edit" } },
        {
          label: suppressed ? "Unsuppress" : "Suppress",
          icon: suppressed ? "view" : "square",
          action: { type: "suppress", suppressed: !suppressed },
        },
        {
          label: "Rename",
          icon: "chevrons-left-right",
          shortcut: "f2",
          action: { type: "rename" },
        },
        {
          label: "Delete",
          icon: "circle-x",
          shortcut: "delete",
          danger: true,
          separatorBefore: true,
          action: { type: "delete" },
        },
      ]
    }
    case "result":
      return [
        plot === n.plot
          ? { label: "Hide", icon: "x", action: { type: "hidePlot" } }
          : { label: "Show", icon: "view", action: { type: "edit" } },
      ]
    case "folder":
      switch (n.id) {
        case "fixtures":
          return SUPPORT_KIND_UI.map((k) => ({
            label: `${k.title}…`,
            icon: k.icon,
            action: { type: "addSupport", kind: k.kind },
          }))
        case "loads":
          return LOAD_KIND_UI.map((k) => ({
            label: `${k.title}…`,
            icon: k.icon,
            action: { type: "addLoad", kind: k.kind },
          }))
        case "thermals":
          return THERMAL_KIND_UI.map((k) => ({
            label: `${k.title}…`,
            icon: k.icon,
            action: { type: "addThermal", kind: k.kind },
          }))
        case "mesh":
          return [
            { label: "Mesh settings…", icon: "mesh", action: { type: "edit" } },
            { label: "Apply Mesh Control…", icon: "mesh-control", action: { type: "meshControl" } },
            { label: "Create mesh", icon: "mesh-control", action: { type: "createMesh" } },
            {
              label: "Show mesh",
              icon: "grid-2x2",
              action: { type: "showMesh" },
              disabled: !hasResults && !hasMesh,
            },
          ]
        case "connections":
          return confirmAllMenu(connections)
        case "connectors":
          return []
        case "results":
          return []
      }
  }
}
