import {
  ANALYSIS_TITLE,
  type DirectionSpec,
  type FaceId,
  type LoadKind,
  type MeshRefineBall,
  type MeshSize,
  type MutatingCommand,
  type NameSelector,
  type Patch,
  type TargetSelector,
  type StudySet,
  type SupportKind,
  directionRefParts,
  formatDirection,
  formatNameSelector,
  formatPoint as point,
  formatQuantity,
  formatSelector,
  isDirectionRef,
  isMaterialId,
  isPlacedPoint,
  materialLibrary,
  plural,
  formatVector,
  tidyNumbers,
} from "@loadpath/contracts"
import { type CriterionEdit, type FieldEdit, type ItemWords, changeText } from "@loadpath/text"
import { criterionChanges } from "./analysis-kinds"
import { kindEntryOf } from "./kinds/available"
import { ITEM_STUDY } from "./kinds/items"
import { LOAD_STUDY, loadEntry } from "./kinds/loads"
import { SUPPORT_STUDY } from "./kinds/supports"
import type { LoadWords } from "./kinds/types"
import type { LoadedGeometry } from "./features"
import {
  type Item,
  type Material,
  type NamedSet,
  type Recorded,
  type Study,
  nextItemNumber,
} from "./model"
import { countPlaces, faceName, facesPlace, type PlaceCount } from "./places"

/**
 * A value as it was typed ("1000 N"), with its numbers read like every other number in Loadpath
 * ("1,000 N"). Every quantity in a sentence goes through here, never its raw `.text`.
 */
const quantityWords = (q: { readonly text: string }): string => tidyNumbers(q.text)

/*
 * Sentences for the study tree, the history and reports. They are read by people, so they use
 * place words ("the top of the base", "the 8 bolt holes around the large bore"), the words the
 * verdict uses (facesPlace), and the names people gave sets, never face ids or geometry handles
 * ("f12", "face.top", "hole1"): with no part loaded, a handle is all there is to say.
 */

/** The study's name for titles and reports; an unnamed study is called by its type ("Static study"). */
export const studyTitle = (study: Study): string =>
  study.name ?? `${ANALYSIS_TITLE[study.analysis.type]} study`

const capitalise = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`

/** An item's kind and sub-kind, as labels distinguish them. */
export type LabelKind =
  | { readonly kind: "support"; readonly type: SupportKind }
  | { readonly kind: "load"; readonly type: LoadKind }
  | { readonly kind: Exclude<Item["kind"], "support" | "load"> }

/** "Fixed-1", "Force-2", "Mesh Control-3" for item number `n`. */
const defaultLabel = (k: LabelKind, n: number | string): string => {
  switch (k.kind) {
    case "support":
      return `${SUPPORT_STUDY[k.type].label}-${n}`
    case "load":
      return `${LOAD_STUDY[k.type].label}-${n}`
    default:
      return `${ITEM_STUDY[k.kind].label}-${n}`
  }
}

const labelKindOf = (item: Item): LabelKind => {
  switch (item.kind) {
    case "support":
      return { kind: "support", type: item.command.kind }
    case "load":
      return { kind: "load", type: item.command.kind }
    default:
      return { kind: item.kind }
  }
}

/** What the tree and history call an item: its name, else "Fixed-1", "Force-2". */
export const itemLabel = (item: Item): string => {
  if (item.command.name !== undefined) return item.command.name
  return defaultLabel(labelKindOf(item), item.id.slice(item.id.indexOf("-") + 1))
}

/**
 * The label the next unnamed item of this kind will get: the same counter the add commands use
 * (`nextItemNumber`), so it stays right after deletes.
 */
export const nextItemLabel = (study: Study, k: LabelKind): string =>
  defaultLabel(k, nextItemNumber(study, k.kind))

/** Names, each once: "hole1, hole2, face.top and 2 more". */
const listWords = (words: readonly string[]): string => {
  const unique = [...new Set(words)]
  if (unique.length <= 3) return unique.join(", ")
  return `${unique.slice(0, 3).join(", ")} and ${unique.length - 3} more`
}

/** Places of faces, each once with its count, and how many faces the rest are. */
const listPlaces = (entries: readonly PlaceCount[]): string => {
  const { places, moreFaces } = countPlaces(entries)
  return moreFaces === 0
    ? places.join(", ")
    : `${places.join(", ")} and ${moreFaces} more ${moreFaces === 1 ? "face" : "faces"}`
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
  return listPlaces([
    ...whole.map((f) => ({ words: f.name, faces: f.faces.length })),
    ...ids
      .filter((id) => !covered.has(id))
      .map((id) => ({ words: faceName(geometry.places, id), faces: 1 })),
  ])
}

const isFaceId = (name: string, geometry: LoadedGeometry | null): boolean =>
  geometry === null ? /^f\d+$/.test(name) : geometry.faces.has(name as FaceId)

/**
 * The faces a geometry handle stands for ("face.top", "hole1", "bolts1"), or null for anything
 * else (a set someone named, a face id). Handles are for commands; sentences say the place.
 */
const handleFaces = (name: string, geometry: LoadedGeometry): readonly FaceId[] | null =>
  geometry.features.find((f) => f.name === name)?.faces ??
  geometry.places.groups.find((g) => g.handle === name)?.members.flatMap((m) => m.faces) ??
  null

/**
 * A name in words: a raw face id or a geometry handle says where it is ("the top of the base"),
 * as the verdict does (facesPlace); a set someone named keeps its name.
 */
const nameWords = (s: NameSelector, geometry: LoadedGeometry | null): string => {
  if (isFaceId(s.name, geometry))
    return geometry === null ? "1 face" : faceName(geometry.places, s.name as FaceId)
  const faces = geometry === null || s.member !== null ? null : handleFaces(s.name, geometry)
  return faces === null || geometry === null
    ? formatNameSelector(s)
    : facesPlace(geometry.places, faces)
}

/** Words for a selector, never a face id. */
export const selectorWords = (
  selector: TargetSelector,
  geometry: LoadedGeometry | null,
): string => {
  switch (selector.by) {
    case "patch":
      return patchWordsOn(selector.patch, nameWords(selector.patch.on, geometry))
    case "name":
      return nameWords(selector, geometry)
    case "names":
      return listWords(selector.names.map((n) => nameWords(n, geometry)))
    case "faces":
      return facesWords(selector.faces, geometry)
    case "query":
      return formatSelector(selector)
  }
}

/** "a 5 mm radius patch on the top of the base", "a 20 mm by 10 mm patch on ...". */
export const patchWordsOn = (patch: Patch, place: string): string =>
  "radius" in patch && patch.radius !== undefined
    ? `a ${patch.radius.text} radius patch on ${place}`
    : `a ${patch.size[0].text} by ${patch.size[1].text} patch on ${place}`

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
  const { selector } = target
  const status =
    target.status === "lost"
      ? " [target lost]"
      : target.status === "needs-confirmation"
        ? " [target needs confirmation]"
        : ""
  // With the part loaded, a query or a handle says the place it matched, as the verdict says
  // places; a set someone named keeps its name, then where it is.
  if (geometry !== null && selector.by !== "patch") {
    const where = facesPlace(
      geometry.places,
      target.members.flatMap((m) => m.faces.map((f) => f.id)),
    )
    const base = selectorWords(selector, geometry)
    const named = selector.by === "name" && base !== where && !isFaceId(selector.name, geometry)
    return `${selector.by === "query" ? where : base}${named ? ` (${where})` : ""}${status}`
  }
  const base = selectorWords(selector, geometry)
  const labels = target.members.map((m) => labelWords(m.label, geometry))
  // Explicit faces and name lists are their own labels; for names and queries, show what they
  // matched. A selector string (">Z[-2]") always shows it: the string alone names no place.
  const isExpression = selector.by === "query" && "op" in selector.query
  const expanded =
    (target.members.length > 1 || isExpression) &&
    selector.by !== "faces" &&
    selector.by !== "names"
      ? ` (${labels.slice(0, 4).join(", ")}${labels.length > 4 ? ", ..." : ""})`
      : ""
  return `${base}${expanded}${status}`
}

const forceText = (value: {
  readonly text: string
  readonly value: number
  readonly mass: number | null
}): string =>
  value.mass === null
    ? quantityWords(value)
    : `${quantityWords(value)} (${formatQuantity(value.value, "force")})`

const ballWords = (ball: MeshRefineBall["around"]): string =>
  `${quantityWords(ball.radius)} of ${formatVector(ball.center)}`

/** A load's direction as written: "−Z", "normal to the top of the base", "along hole1, reversed". */
export const directionText = (d: DirectionSpec, geometry: LoadedGeometry | null): string => {
  if (!isDirectionRef(d)) return formatDirection(d)
  const { by, target, reverse } = directionRefParts(d)
  const on = selectorWords(target, geometry)
  return by === "normal"
    ? `normal to ${on}, ${reverse ? "out of" : "into"} the part`
    : `along ${on}${reverse ? ", reversed" : ""}`
}

/** The words a load's short sentence is made of, with the part (or none) it reads against. */
const shortWords = (at: string, geometry: LoadedGeometry | null): LoadWords => ({
  at,
  way: "",
  direction: (d) => directionText(d, geometry),
  vector: formatVector,
  quantity: quantityWords,
  force: forceText,
})

/** The item's sentence without its name or suppression: "Force 500 N on the top of the base, −Z". */
const itemSentence = (item: Item, geometry: LoadedGeometry | null): string => {
  const on = targetText(item, geometry)
  switch (item.kind) {
    case "support":
      return SUPPORT_STUDY[item.command.kind].short(on)
    case "refine": {
      const c = item.command
      return c.by === "around"
        ? `Mesh refinement ${quantityWords(c.size)} within ${ballWords(c.around)}`
        : `Mesh refinement ${quantityWords(c.size)} on ${on}`
    }
    case "load":
      return loadEntry(item.command).short(item.command, shortWords(on, geometry))
    default:
      return `${capitalise(kindEntryOf(item.command).noun)}${on === "" ? "" : ` on ${on}`}`
  }
}

/**
 * One human sentence for a study item, for the activity feed, study tree and reports:
 * "Force 500 N on the top of the base, −Z", "Fixed support on holes.mount[*] (the 2 bolt holes in the base) “Bolt holes”".
 */
export const describeItem = (item: Item, geometry: LoadedGeometry | null): string => {
  const name = item.command.name === undefined ? "" : ` “${item.command.name}”`
  const suppressed = item.suppressed ? " (suppressed)" : ""
  return `${itemSentence(item, geometry)}${name}${suppressed}`
}

// ---------------------------------------------------------------------------------------------
// History words: what a change names, for @loadpath/text's change sentences

/** An item as a history line names it. */
export const itemWords = (item: Item, geometry: LoadedGeometry | null): ItemWords => ({
  label: itemLabel(item),
  sentence: itemSentence(item, geometry),
})

/** The text of one field of an item's command, as the tree would show it. */
const fieldText = (item: Item, field: string, geometry: LoadedGeometry | null): string => {
  const c = item.command as unknown as Readonly<Record<string, unknown>>
  const raw = c[field]
  if (field === "target") return targetText(item, geometry)
  if (field === "name") return item.command.name === undefined ? "none" : `“${item.command.name}”`
  if (raw === undefined) return "none"
  if (field === "direction" && item.kind === "load" && "direction" in item.command)
    return directionText(item.command.direction, geometry)
  if (field === "point" && item.kind === "load" && "point" in item.command) {
    const at = item.command.point
    return isPlacedPoint(at) ? selectorWords(at.at, geometry) : point(at)
  }
  if (typeof raw === "object" && raw !== null && "text" in raw)
    return quantityWords({ text: String(raw.text) })
  return typeof raw === "string" || typeof raw === "number" || typeof raw === "boolean"
    ? String(raw)
    : JSON.stringify(raw)
}

/** One patched field of an item, before and after. */
export const fieldEdit = (
  before: Item,
  after: Item,
  field: string,
  geometry: LoadedGeometry | null,
): FieldEdit => ({
  field,
  from: fieldText(before, field, geometry),
  to: fieldText(after, field, geometry),
})

/** A selector in words for a named set; a selector string also says what it matched. */
export const namedSetWords = (set: NamedSet, geometry: LoadedGeometry | null): string => {
  const { selector } = set.target
  return selector.by === "query" && "op" in selector.query
    ? `${selectorWords(selector, geometry)} (${
        geometry === null
          ? listWords(set.target.members.map((m) => labelWords(m.label, geometry)))
          : facesPlace(
              geometry.places,
              set.target.members.flatMap((m) => m.faces.map((f) => f.id)),
            )
      })`
    : selectorWords(selector, geometry)
}

/** The material's name for history: "Aluminium 6061-T6", "Delrin". */
export const materialWords = (material: Material): string => material.properties.name

/** The global mesh size as written: "auto", "fine", "2 mm". */
export const meshSizeWords = (size: MeshSize): string => size.preset ?? quantityWords(size.size)

/** A library material's name ("Aluminium 6061-T6"); an id the library lacks stays as written, quoted. */
const libraryMaterialName = (id: string): string =>
  isMaterialId(id) ? materialLibrary[id].name : JSON.stringify(id)

/** The name and criteria a study.set names, `from` the study's values before it (null when unknown). */
export const criterionEdits = (
  command: StudySet,
  before: Pick<Study, "name" | "analysis" | "geometry"> | null,
): readonly CriterionEdit[] => [
  ...(command.name === undefined
    ? []
    : [
        {
          criterion: "name",
          from: before === null || before.name === null ? null : `"${before.name}"`,
          to: `"${command.name}"`,
        },
      ]),
  ...criterionChanges(command, before?.analysis ?? null),
  ...(command.up === undefined
    ? []
    : [
        {
          criterion: "the view's up axis",
          from:
            before === null || before.geometry.status === "none" ? null : before.geometry.source.up,
          to: command.up,
        },
      ]),
]

/**
 * A sentence for a command alone, without the study it changed: for history entries from study
 * files written before sentences were recorded. No face ids, like every sentence.
 */
export const describeCommand = (command: MutatingCommand): string => {
  switch (command.cmd) {
    case "geometry.import":
      return changeText({ kind: "geometry-imported", path: command.path, replaced: null })
    case "study.new":
      return changeText({ kind: "study-cleared" })
    case "selection.name":
      return changeText({
        kind: "set-named",
        name: command.name,
        target: selectorWords(command.target, null),
        replaced: false,
      })
    case "selection.remove":
      return changeText({ kind: "set-removed", name: command.name })
    case "selection.confirm":
      return "item" in command.target
        ? `Confirmed ${command.target.item} after a re-import`
        : `Confirmed named set "${command.target.selection}" after a re-import`
    case "material.assign":
      return "material" in command
        ? changeText({
            kind: "material-set",
            from: null,
            to: libraryMaterialName(command.material),
          })
        : `Set custom material ${command.custom.name}`
    case "support.add":
      return `Added ${command.kind} support on ${selectorWords(command.target, null)}`
    case "load.add":
      return loadEntry(command).added(
        command,
        shortWords(
          "target" in command ? selectorWords(command.target, null) : "the whole part",
          null,
        ),
      )
    case "mesh.set":
      return changeText({ kind: "mesh-sized", from: null, to: meshSizeWords(command.size) })
    case "mesh.refine":
      return command.by === "around"
        ? `Refined mesh to ${quantityWords(command.size)} within ${ballWords(command.around)}`
        : `Refined mesh to ${quantityWords(command.size)} on ${selectorWords(command.target, null)}`
    case "study.set":
      return changeText({
        kind: "criteria-set",
        type:
          command.analysis === undefined
            ? null
            : { to: ANALYSIS_TITLE[command.analysis.type], dropped: [] },
        edits: criterionEdits(command, null),
      })
    case "item.update":
      return `Updated ${command.id}: ${Object.keys(command.patch).join(", ")}`
    case "item.remove":
      return `Removed ${command.id}`
    case "item.suppress":
      return `${command.suppressed ? "Suppressed" : "Restored"} ${command.id}`
    case "contact.set":
    case "connector.add":
    case "thermal.add":
    case "shell.set":
    case "beam.set":
    case "body.idealise":
      return `Added ${kindEntryOf(command).noun}`
  }
}

/**
 * "Claude (agent): Added Fixed-1: fixed support on holes.mount[*] (hole1, hole2)": the change
 * with its author (and who approved it, for a proposal), composed only for display. Code that
 * needs the change reads `sentence`.
 */
export const describeEntry = (entry: Recorded): string =>
  `${entry.author.name} (${entry.author.kind}${
    entry.approvedBy === undefined ? "" : `, approved by ${entry.approvedBy.name}`
  }): ${entry.sentence}`
