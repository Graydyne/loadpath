import {
  type FaceId,
  type HistoryEntry,
  type LoadKind,
  type SupportKind,
  type MutatingCommand,
  type NameSelector,
  type Selector,
  formatDirection,
  formatNameSelector,
  formatPoint as point,
  formatQuantity,
  formatSelector,
  isMaterialId,
  materialLibrary,
  plural,
} from "@loadpath/contracts"
import type { LoadedGeometry } from "./features"
import { type Item, type Study, allItems, findItem, nextItemNumber } from "./model"
import { faceName } from "./places"

/*
 * Sentences for the study tree, the history and reports. They are read by people, so they use
 * names ("hole1", "face.top") and place words ("the top of the base"), never face ids: a face
 * picked without a name is described by where it is.
 */

/** The study's name for titles and reports; unnamed studies read as SolidWorks' default kind. */
export const studyTitle = (study: Study): string => study.name ?? "Static study"

const capitalise = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`
const lowerFirst = (s: string): string => `${s.charAt(0).toLowerCase()}${s.slice(1)}`

const SUPPORT_LABEL = { fixed: "Fixed", sliding: "Roller/Slider", pinned: "Fixed" } as const
const LOAD_LABEL = {
  force: "Force",
  pressure: "Pressure",
  gravity: "Gravity",
  bearing: "Bearing",
  remote: "Remote",
} as const

/** An item's kind and sub-kind, as labels distinguish them. */
export type LabelKind =
  | { readonly kind: "support"; readonly type: SupportKind }
  | { readonly kind: "load"; readonly type: LoadKind }
  | { readonly kind: "refine" }

/** SolidWorks style "Fixed-1", "Force-2", "Mesh Control-3" for item number `n`. */
const defaultLabel = (k: LabelKind, n: number | string): string => {
  switch (k.kind) {
    case "support":
      return `${SUPPORT_LABEL[k.type]}-${n}`
    case "load":
      return `${LOAD_LABEL[k.type]}-${n}`
    case "refine":
      return `Mesh Control-${n}`
  }
}

/** What the tree and history call an item: its name, else SolidWorks style "Fixed-1", "Force-2". */
export const itemLabel = (item: Item): string => {
  if (item.command.name !== undefined) return item.command.name
  const n = item.id.slice(item.id.indexOf("-") + 1)
  return defaultLabel(
    item.kind === "refine"
      ? { kind: "refine" }
      : ({ kind: item.kind, type: item.command.kind } as LabelKind),
    n,
  )
}

/**
 * The label the next unnamed item of this kind will get: the same counter the add commands use
 * (`nextItemNumber`), so it stays right after deletes.
 */
export const nextItemLabel = (study: Study, k: LabelKind): string =>
  defaultLabel(k, nextItemNumber(study, k.kind))

const listWords = (words: readonly string[]): string => {
  const unique = [...new Set(words)]
  if (unique.length <= 3) return unique.join(", ")
  return `${unique.slice(0, 3).join(", ")} and ${unique.length - 3} more`
}

/** Words for explicit faces: whole features by name, other faces by where they are. */
const facesWords = (ids: readonly FaceId[], geometry: LoadedGeometry | null): string => {
  if (geometry === null) return plural(ids.length, { one: "face", other: "faces" })
  const whole = geometry.features.filter(
    (f) => f.kind !== "planar" && f.faces.every((id) => ids.includes(id)),
  )
  const exact = geometry.features.find(
    (f) => f.faces.length === ids.length && f.faces.every((id) => ids.includes(id)),
  )
  if (exact !== undefined) return exact.name
  const covered = new Set(whole.flatMap((f) => f.faces))
  return listWords([
    ...whole.map((f) => f.name),
    ...ids.filter((id) => !covered.has(id)).map((id) => faceName(geometry.places, id)),
  ])
}

const isFaceId = (name: string, geometry: LoadedGeometry | null): boolean =>
  geometry === null ? /^f\d+$/.test(name) : geometry.faces.has(name as FaceId)

/** A name as written, unless it is a raw face id: then where that face is. */
const nameWords = (s: NameSelector, geometry: LoadedGeometry | null): string =>
  isFaceId(s.name, geometry)
    ? geometry === null
      ? "1 face"
      : faceName(geometry.places, s.name as FaceId)
    : formatNameSelector(s)

/** Words for a selector, never a face id. */
export const selectorWords = (selector: Selector, geometry: LoadedGeometry | null): string => {
  if ("name" in selector) return nameWords(selector, geometry)
  if ("names" in selector) return listWords(selector.names.map((n) => nameWords(n, geometry)))
  if ("faces" in selector) return facesWords(selector.faces, geometry)
  return formatSelector(selector)
}

/** A member's label in words: labels of single picked faces are face ids. */
const labelWords = (label: string, geometry: LoadedGeometry | null): string =>
  isFaceId(label, geometry)
    ? geometry === null
      ? "a face"
      : faceName(geometry.places, label as FaceId)
    : label

const targetText = (item: Item, geometry: LoadedGeometry | null): string => {
  const target = item.target
  if (target === null) return ""
  const base = selectorWords(target.selector, geometry)
  const labels = target.members.map((m) => labelWords(m.label, geometry))
  // Explicit faces and name lists are their own labels; for names and queries, show what they
  // matched. A selector string (">Z[-2]") always shows it: the string alone names no place.
  const isExpression = "query" in target.selector && "op" in target.selector.query
  const expanded =
    (target.members.length > 1 || isExpression) &&
    !("faces" in target.selector) &&
    !("names" in target.selector)
      ? ` (${labels.slice(0, 4).join(", ")}${labels.length > 4 ? ", ..." : ""})`
      : ""
  const status =
    target.status === "lost"
      ? " [target lost]"
      : target.status === "needs-confirmation"
        ? " [target needs confirmation]"
        : ""
  return `${base}${expanded}${status}`
}

const forceText = (value: {
  readonly text: string
  readonly value: number
  readonly mass: number | null
}): string =>
  value.mass === null ? value.text : `${value.text} (${formatQuantity(value.value, "force")})`

/** The item's sentence without its name or suppression: "Force 500 N on face.top, −Z". */
const itemSentence = (item: Item, geometry: LoadedGeometry | null): string => {
  const on = targetText(item, geometry)
  switch (item.kind) {
    case "support":
      return `${capitalise(item.command.kind)} support on ${on}`
    case "refine":
      return `Mesh refinement ${item.command.size.text} on ${on}`
    case "load": {
      const c = item.command
      switch (c.kind) {
        case "gravity":
          return `Gravity ${c.value.text}, ${formatDirection(c.direction)}`
        case "pressure":
          return `Pressure ${c.value.text} on ${on}`
        case "force":
          return `Force ${forceText(c.value)} on ${on}, ${formatDirection(c.direction)}`
        case "bearing":
          return `Bearing load ${forceText(c.value)} on ${on}, ${formatDirection(c.direction)}`
        case "remote":
          return `Remote force ${forceText(c.value)} on ${on}, ${formatDirection(c.direction)}, at ${point(c.point)}`
      }
    }
  }
}

/**
 * One human sentence for a study item, for the activity feed, study tree and reports:
 * "Force 500 N on face.top, −Z", "Fixed support on holes.mount[*] (hole1, hole2) “Bolt holes”".
 */
export const describeItem = (item: Item, geometry: LoadedGeometry | null): string => {
  const name = item.command.name === undefined ? "" : ` “${item.command.name}”`
  const suppressed = item.suppressed ? " (suppressed)" : ""
  return `${itemSentence(item, geometry)}${name}${suppressed}`
}

// ---------------------------------------------------------------------------------------------
// History sentences

/** The text of one field of an item's command, as the tree would show it. */
const fieldText = (item: Item, field: string, geometry: LoadedGeometry | null): string => {
  const c = item.command as unknown as Readonly<Record<string, unknown>>
  const raw = c[field]
  if (field === "target") return targetText(item, geometry)
  if (field === "name") return item.command.name === undefined ? "none" : `“${item.command.name}”`
  if (raw === undefined) return "none"
  if (field === "direction" && item.kind === "load" && "direction" in item.command)
    return formatDirection(item.command.direction)
  if (field === "point" && item.kind === "load" && item.command.kind === "remote")
    return point(item.command.point)
  if (typeof raw === "object" && raw !== null && "text" in raw) return String(raw.text)
  return typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean"
    ? String(raw)
    : JSON.stringify(raw)
}

/** "500 N → 750 N" for the value; "direction −Z → +X" for every other field. */
const fieldChange = (
  before: Item,
  after: Item,
  field: string,
  geometry: LoadedGeometry | null,
): string => {
  const from = fieldText(before, field, geometry)
  const to = fieldText(after, field, geometry)
  const change = from === to ? `${to} (unchanged)` : `${from} → ${to}`
  return field === "value" ? change : `${field} ${change}`
}

/** `from`: the value before, null when none was set, undefined when not known. */
const criterionChange = (
  what: string,
  from: string | null | undefined,
  to: string | null | undefined,
): string[] => {
  if (to === undefined) return []
  if (to === null)
    return [typeof from === "string" ? `cleared ${what} (was ${from})` : `cleared ${what}`]
  return [
    typeof from !== "string" || from === to
      ? `set ${what} ${to}`
      : `changed ${what}: ${from} → ${to}`,
  ]
}

/** A library material's name ("Aluminium 6061-T6"); an id the library lacks stays as written, quoted. */
const libraryMaterialName = (id: string): string =>
  isMaterialId(id) ? materialLibrary[id].name : JSON.stringify(id)

const materialName = (study: Study): string | null => study.material?.properties.name ?? null

const sentenceOf = (clauses: readonly string[]): string => capitalise(clauses.join("; "))

/**
 * The history sentence for a change, written when it is applied, so it can name what the change
 * replaced: "Updated Force-1: 500 N → 750 N". `before` and `after` are the study around it.
 */
export const describeChange = (before: Study, after: Study, command: MutatingCommand): string => {
  const geometry = before.geometry.status === "loaded" ? before.geometry.geometry : null
  const afterGeometry = after.geometry.status === "loaded" ? after.geometry.geometry : null
  switch (command.cmd) {
    case "geometry.import":
      return before.geometry.status === "none" || before.geometry.source.path === command.path
        ? `Imported geometry ${command.path}`
        : `Replaced geometry ${before.geometry.source.path} with ${command.path}`
    case "selection.name": {
      const set = after.selections.find((s) => s.name === command.name)
      const target = command.target
      // A selector string names no place by itself: say what it matched.
      const words =
        set !== undefined && "query" in target && "op" in target.query
          ? `${selectorWords(target, geometry)} (${listWords(set.target.members.map((m) => labelWords(m.label, afterGeometry)))})`
          : selectorWords(target, geometry)
      return before.selections.some((s) => s.name === command.name)
        ? `Changed named set "${command.name}" to ${words}`
        : `Named ${words} as "${command.name}"`
    }
    case "material.assign": {
      const from = materialName(before)
      const to = materialName(after) ?? ""
      return from === null || from === to
        ? `Set material ${to}`
        : `Changed material: ${from} → ${to}`
    }
    case "support.add":
    case "load.add":
    case "mesh.refine": {
      const item = allItems(after).find((i) => findItem(before, i.id) === undefined)
      return item === undefined
        ? describeCommand(command)
        : `Added ${itemLabel(item)}: ${lowerFirst(itemSentence(item, afterGeometry))}`
    }
    case "mesh.set": {
      const from = before.mesh.size.preset ?? before.mesh.size.size.text
      const to = command.size.preset ?? command.size.size.text
      return from === to ? `Set mesh size ${to}` : `Changed mesh size: ${from} → ${to}`
    }
    case "study.set":
      return sentenceOf([
        ...criterionChange(
          "name",
          before.name === null ? null : `"${before.name}"`,
          command.name === undefined ? undefined : `"${command.name}"`,
        ),
        ...criterionChange(
          "target safety factor",
          before.criteria.targetSafetyFactor === null
            ? null
            : String(before.criteria.targetSafetyFactor),
          command.targetSafetyFactor === undefined || command.targetSafetyFactor === null
            ? command.targetSafetyFactor
            : String(command.targetSafetyFactor),
        ),
        ...criterionChange(
          "max displacement",
          before.criteria.maxDisplacement?.text ?? null,
          command.maxDisplacement === undefined || command.maxDisplacement === null
            ? command.maxDisplacement
            : command.maxDisplacement.text,
        ),
      ])
    case "item.update": {
      const from = findItem(before, command.id)
      const to = findItem(after, command.id)
      if (from === undefined || to === undefined) return describeCommand(command)
      const changes = Object.keys(command.patch).map((field) =>
        fieldChange(from, to, field, field === "target" ? afterGeometry : geometry),
      )
      return `Updated ${itemLabel(from)}: ${changes.join(", ")}`
    }
    case "item.remove": {
      const item = findItem(before, command.id)
      return item === undefined
        ? describeCommand(command)
        : `Removed ${itemLabel(item)} (${lowerFirst(itemSentence(item, geometry))})`
    }
    case "item.suppress": {
      const item = findItem(before, command.id)
      return item === undefined
        ? describeCommand(command)
        : `${command.suppressed ? "Suppressed" : "Restored"} ${itemLabel(item)}`
    }
    case "study.new":
    case "selection.remove":
      return describeCommand(command)
  }
}

/**
 * A sentence for a command alone, without the study it changed: for history entries from study
 * files written before sentences were recorded. No face ids, like every sentence.
 */
export const describeCommand = (command: MutatingCommand): string => {
  switch (command.cmd) {
    case "geometry.import":
      return `Imported geometry ${command.path}`
    case "study.new":
      return "Started a new study on the same part"
    case "selection.name":
      return `Named ${selectorWords(command.target, null)} as "${command.name}"`
    case "selection.remove":
      return `Removed named set "${command.name}"`
    case "material.assign":
      return "material" in command
        ? `Set material ${libraryMaterialName(command.material)}`
        : `Set custom material ${command.custom.name}`
    case "support.add":
      return `Added ${command.kind} support on ${selectorWords(command.target, null)}`
    case "load.add":
      return command.kind === "gravity"
        ? `Added gravity ${command.value.text}, ${formatDirection(command.direction)}`
        : `Added ${command.kind} ${command.value.text} on ${selectorWords(command.target, null)}`
    case "mesh.set":
      return `Set mesh size ${command.size.preset ?? command.size.size.text}`
    case "mesh.refine":
      return `Refined mesh to ${command.size.text} on ${selectorWords(command.target, null)}`
    case "study.set":
      return sentenceOf([
        ...criterionChange(
          "name",
          undefined,
          command.name === undefined ? undefined : `"${command.name}"`,
        ),
        ...criterionChange(
          "target safety factor",
          undefined,
          command.targetSafetyFactor === undefined || command.targetSafetyFactor === null
            ? command.targetSafetyFactor
            : String(command.targetSafetyFactor),
        ),
        ...criterionChange(
          "max displacement",
          undefined,
          command.maxDisplacement === undefined || command.maxDisplacement === null
            ? command.maxDisplacement
            : command.maxDisplacement.text,
        ),
      ])
    case "item.update":
      return `Updated ${command.id}: ${Object.keys(command.patch).join(", ")}`
    case "item.remove":
      return `Removed ${command.id}`
    case "item.suppress":
      return `${command.suppressed ? "Suppressed" : "Restored"} ${command.id}`
  }
}

/** "Claude (agent): Added Fixed-1: fixed support on holes.mount[*] (hole1, hole2)". */
export const describeEntry = (entry: HistoryEntry): string =>
  `${entry.author.name} (${entry.author.kind}): ${entry.sentence ?? describeCommand(entry.cmd)}`
