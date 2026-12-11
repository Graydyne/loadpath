import type { CommandJson, FaceId, Vec3 } from "@loadpath/contracts"
import type { ItemSnapshot, StudySnapshot } from "../protocol"
import { draftDirection } from "./direction"
import type { DirectionJson } from "./load-draft"
import {
  type ItemView,
  type LoadAddJson,
  type LoadView,
  type MeshRefineJson,
  type RefineView,
  type SupportAddJson,
  type SupportView,
  type ThermalAddJson,
  type ThermalView,
  findItem,
} from "./study-view"

/*
 * The open panel's draft, drawn on the part before OK. A draft is the very command the panel's OK
 * would send (an add, or an item.update of the item being edited) and the faces its selection box
 * holds, so what is drawn is what OK applies. Nothing here reaches the session.
 */

/** What an item panel would send on OK, and the faces its selection box resolves to now. */
export interface Draft {
  readonly command: CommandJson
  readonly faces: readonly FaceId[]
}

/** The draft's glyphs, and the committed item they replace while it is being edited. */
export interface DraftScene {
  readonly supports: readonly SupportView[]
  readonly loads: readonly LoadView[]
  readonly refinements: readonly RefineView[]
  readonly thermals: readonly ThermalView[]
  /** The id of the item being edited: its committed glyph is hidden under the draft. */
  readonly hidden: string | null
}

const DRAFT_ID = "draft" as ItemSnapshot["id"]

type Snap = Pick<StudySnapshot, "items" | "geometry" | "selections">

/** A snapshot item for the draft: the edited item's own fields, or a blank new one. */
const base = (edited: ItemView | null, faces: readonly FaceId[]) => ({
  id: edited?.id ?? DRAFT_ID,
  name: edited?.name ?? null,
  label: edited?.label ?? "",
  sentence: "",
  plain: "",
  suppressed: false,
  createdBy: edited?.createdBy ?? { kind: "human" as const, name: "You" },
  faces: [...faces],
  status: "ok" as const,
  review: null,
})

const loadView = (
  command: LoadAddJson,
  edited: ItemView | null,
  faces: readonly FaceId[],
  snap: Snap,
): LoadView => {
  const direction: Vec3 | null =
    "direction" in command ? draftDirection(command.direction as DirectionJson, snap) : null
  return {
    ...base(edited, faces),
    kind: "load",
    type: command.kind,
    command,
    ...(direction === null ? {} : { direction }),
  }
}

const EMPTY: Omit<DraftScene, "hidden"> = {
  supports: [],
  loads: [],
  refinements: [],
  thermals: [],
}

/** The scene for one add command: one ghost of its kind. */
const sceneOf = (
  command: CommandJson,
  edited: ItemView | null,
  faces: readonly FaceId[],
  snap: Snap,
): Omit<DraftScene, "hidden"> => {
  if (command.cmd === "support.add")
    return {
      ...EMPTY,
      supports: [
        {
          ...base(edited, faces),
          kind: "support",
          type: command.kind,
          command: command as SupportAddJson,
        },
      ],
    }
  if (command.cmd === "load.add")
    return { ...EMPTY, loads: [loadView(command as LoadAddJson, edited, faces, snap)] }
  if (command.cmd === "mesh.refine")
    return {
      ...EMPTY,
      refinements: [
        {
          ...base(edited, faces),
          kind: "refine",
          type: "refine",
          command: command as MeshRefineJson,
          status: "target" in command ? "ok" : null,
        },
      ],
    }
  if (command.cmd === "thermal.add")
    return {
      ...EMPTY,
      thermals: [
        {
          ...base(edited, faces),
          kind: "thermal",
          type: command.kind,
          command: command as ThermalAddJson,
        },
      ],
    }
  // Any other command adds nothing the viewport draws ahead of time.
  return EMPTY
}

/**
 * The item an item.update would leave: the item's creating command with the patch laid over it.
 * Patch fields are the add command's own fields (kind, target, value, direction, point, size).
 */
const patched = (item: ItemView, patch: Readonly<Record<string, unknown>>): CommandJson => {
  const { name: _name, ...fields } = patch
  return { ...item.command, ...fields } as CommandJson
}

/** The draft as glyphs on `snap`, or null when there is nothing to draw. */
export function draftScene(snap: Snap | null, draft: Draft | null | undefined): DraftScene | null {
  if (!snap || !draft) return null
  const c = draft.command
  if (c.cmd === "item.update") {
    const item = findItem(snap, c.id)
    if (item === null) return null
    return {
      ...sceneOf(patched(item, c.patch as Record<string, unknown>), item, draft.faces, snap),
      hidden: item.id,
    }
  }
  return { ...sceneOf(c, null, draft.faces, snap), hidden: null }
}

/** `items` without the one being edited, whose draft is drawn instead. */
export const withoutHidden = <T extends { readonly id: string }>(
  items: readonly T[],
  hidden: string | null,
): readonly T[] => (hidden === null ? items : items.filter((i) => i.id !== hidden))

/** A stable key for a draft, so a panel re-rendering with the same draft changes nothing. */
export const draftKey = (draft: Draft | null): string =>
  draft === null ? "" : JSON.stringify(draft)
