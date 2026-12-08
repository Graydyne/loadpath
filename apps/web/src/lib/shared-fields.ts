import type { CommandJson, LoadKind, SupportKind } from "@loadpath/contracts"
import type { ItemView } from "./study-view"

/*
 * Several study items edited as one (Penpot's multiple selection): a field the items agree on has
 * its value; one they differ on is Mixed, which has no value at all, so no code path can write a
 * Mixed field back. OK sends only the fields the person set, as one study.apply: one change in
 * the history, one undo step, and the same command an agent sends through study_apply.
 */

/** A field of several items: the value they share, or Mixed. */
export type Shared<T> = { readonly kind: "same"; readonly value: T } | { readonly kind: "mixed" }

const MIXED = { kind: "mixed" } as const

/** One value when every item has it (compared as JSON, so lists compare by content). */
function shared<T>(values: readonly T[]): Shared<T> {
  const [first, ...rest] = values
  if (first === undefined) return MIXED
  const key = JSON.stringify(first)
  return rest.every((v) => JSON.stringify(v) === key) ? { kind: "same", value: first } : MIXED
}

/** What every selected item has, whatever its kind. */
interface Common {
  readonly ids: readonly string[]
  readonly suppressed: Shared<boolean>
  /** Their faces, sorted; Mixed when any item is on other faces. */
  readonly faces: Shared<readonly string[]>
}

/**
 * The fields a selection of items shares. Items of one kind share that kind's fields: supports
 * their type, loads of one load kind their magnitude, mesh controls their size. Items of several
 * kinds share only what every item has.
 */
export type SharedFields = Common &
  (
    | { readonly kind: "support"; readonly type: Shared<SupportKind> }
    | { readonly kind: "load"; readonly load: LoadKind; readonly value: Shared<string> }
    | { readonly kind: "refine"; readonly size: Shared<string> }
    | { readonly kind: "different" }
  )

/** The fields of the panel as edited: the same shape, each field Mixed until it is set. */
export type BulkDraft = SharedFields

export function sharedFields(items: readonly ItemView[]): SharedFields {
  const common: Common = {
    ids: items.map((i) => i.id),
    suppressed: shared(items.map((i) => i.suppressed)),
    faces: shared(items.map((i) => i.faces.toSorted())),
  }
  const supports = items.flatMap((i) => (i.kind === "support" ? [i] : []))
  const loads = items.flatMap((i) => (i.kind === "load" ? [i] : []))
  const refines = items.flatMap((i) => (i.kind === "refine" ? [i] : []))
  if (supports.length === items.length)
    return { ...common, kind: "support", type: shared(supports.map((s) => s.command.kind)) }
  const load = loads[0]?.command.kind
  if (
    load !== undefined &&
    loads.length === items.length &&
    loads.every((l) => l.command.kind === load)
  )
    return { ...common, kind: "load", load, value: shared(loads.map((l) => l.command.value)) }
  if (refines.length === items.length)
    return { ...common, kind: "refine", size: shared(refines.map((r) => r.command.size)) }
  return { ...common, kind: "different" }
}

/** The panel's starting draft: every field as the items have it. */
export const draftOf = <F extends SharedFields>(fields: F): F => fields

/** A field the person set to a value that differs from what this item had when the panel opened. */
const setTo = <T>(field: Shared<T>, had: T): T | null =>
  field.kind === "same" && JSON.stringify(field.value) !== JSON.stringify(had) ? field.value : null

/** One item's changes: its patch (only the fields that change it) and its suppression. */
function changesOf(item: ItemView, draft: BulkDraft): CommandJson[] {
  const patch: Record<string, unknown> = {}
  if (draft.kind === "support" && item.kind === "support") {
    const kind = setTo(draft.type, item.command.kind)
    if (kind !== null) patch["kind"] = kind
  } else if (draft.kind === "load" && item.kind === "load") {
    const value = setTo(draft.value, item.command.value)
    if (value !== null) patch["value"] = value
  } else if (draft.kind === "refine" && item.kind === "refine") {
    const size = setTo(draft.size, item.command.size)
    if (size !== null) patch["size"] = size
  }
  const suppressed = setTo(draft.suppressed, item.suppressed)
  return [
    ...(Object.keys(patch).length > 0
      ? [{ cmd: "item.update", id: item.id, patch } satisfies CommandJson]
      : []),
    ...(suppressed !== null
      ? [{ cmd: "item.suppress", id: item.id, suppressed } satisfies CommandJson]
      : []),
  ]
}

/** Commands as one change, or null when there is none. */
const asOne = (commands: readonly CommandJson[]): CommandJson | null =>
  commands.length === 0 ? null : ({ cmd: "study.apply", commands } as CommandJson)

/**
 * What OK sends for several items: each field the person set, to every item it changes, as one
 * study.apply. Compared with the items as they were when the panel opened (`opened`), so a field
 * left alone never overwrites what someone changed meanwhile (plans/007's rule, for several).
 * Null when nothing changed.
 */
export const bulkEdit = (opened: readonly ItemView[], draft: BulkDraft): CommandJson | null =>
  asOne(opened.flatMap((item) => changesOf(item, draft)))

/** Suppress (or restore) every item not already so, as one change; null when all are. */
export const bulkSuppress = (items: readonly ItemView[], suppressed: boolean): CommandJson | null =>
  asOne(
    items
      .filter((i) => i.suppressed !== suppressed)
      .map((i) => ({ cmd: "item.suppress", id: i.id, suppressed }) satisfies CommandJson),
  )

/** Delete every item, as one change. */
export const bulkDelete = (ids: readonly string[]): CommandJson | null =>
  asOne(ids.map((id) => ({ cmd: "item.remove", id }) satisfies CommandJson))
