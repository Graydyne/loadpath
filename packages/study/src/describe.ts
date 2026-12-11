import {
  ANALYSIS_TITLE,
  type Direction,
  type DirectionSpec,
  type FaceId,
  FaceIdSchema,
  type Goal,
  goalText,
  type ItemId,
  type ConnectorKind,
  type ThermalKind,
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
  formatNumber,
  formatPoint as point,
  formatQuantity,
  formatSelector,
  isDirectionRef,
  itemIdKind,
  isPlacedPoint,
  materialLibrary,
  plural,
  formatVector,
  tidyNumbers,
  nonlinearOf,
} from "@loadpath/contracts"
import {
  type CriterionEdit,
  type FieldEdit,
  type ItemWords,
  type PlainText,
  type TypeEdit,
  changeText,
  plainText,
} from "@loadpath/text"
import { Result, Struct } from "effect"
import { criterionChanges } from "./analysis-kinds"
import { kindEntryOf } from "./kinds/available"
import { CONNECTOR_STUDY, connectorStudyOf } from "./kinds/connectors"
import { THERMAL_STUDY, thermalStudyOf } from "./kinds/thermals"
import { ITEM_STUDY } from "./kinds/items"
import { LOAD_STUDY, loadEntry } from "./kinds/loads"
import { SUPPORT_STUDY } from "./kinds/supports"
import type { LoadWords } from "./kinds/types"
import { type LoadedGeometry, faceNamed } from "./features"
import type { StoredAnchor } from "./markup-anchor"
import {
  type Item,
  type Material,
  type NamedSet,
  type Recorded,
  type Study,
  type Target,
  membersFaces,
  nextItemNumber,
  targetFaces,
} from "./model"
import { countPlaces, faceName, facesPlace, type PlaceCount } from "./places"
import { resolveSelector } from "./resolve"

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
  | { readonly kind: "connector"; readonly type: ConnectorKind }
  | { readonly kind: "thermal"; readonly type: ThermalKind }
  | { readonly kind: Exclude<Item["kind"], "support" | "load" | "connector" | "thermal"> }

/** "Fixed-1", "Force-2", "Mesh Control-3" for item number `n`. */
const defaultLabel = (k: LabelKind, n: number | string): string => {
  if (k.kind === "support") return `${SUPPORT_STUDY[k.type].label}-${n}`
  if (k.kind === "load") return `${LOAD_STUDY[k.type].label}-${n}`
  if (k.kind === "connector") return `${CONNECTOR_STUDY[k.type].label}-${n}`
  if (k.kind === "thermal") return `${THERMAL_STUDY[k.type].label}-${n}`
  // Every other item kind is labelled by its own entry in the item table.
  return `${ITEM_STUDY[k.kind].label}-${n}`
}

const labelKindOf = (item: Item): LabelKind => {
  if (item.kind === "support") return { kind: "support", type: item.command.kind }
  if (item.kind === "load") return { kind: "load", type: item.command.kind }
  if (item.kind === "connector") return { kind: "connector", type: item.command.kind }
  if (item.kind === "thermal") return { kind: "thermal", type: item.command.kind }
  return { kind: item.kind }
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

/**
 * Words for explicit faces, each place once with its count: whole features by where they are
 * ("the front hole in the base"), never by handle, other faces by where they are.
 */
const facesWords = (ids: readonly FaceId[], geometry: LoadedGeometry | null): string => {
  if (geometry === null) return plural(ids.length, { one: "face", other: "faces" })
  const whole = geometry.features.filter(
    (f) => f.kind !== "planar" && f.faces.every((id) => ids.includes(id)),
  )
  const exact = geometry.features.find(
    (f) => f.faces.length === ids.length && f.faces.every((id) => ids.includes(id)),
  )
  if (exact !== undefined) return facesPlace(geometry.places, exact.faces)
  const covered = new Set(whole.flatMap((f) => f.faces))
  return listPlaces([
    ...whole.map((f) => ({ words: facesPlace(geometry.places, f.faces), faces: f.faces.length })),
    ...ids
      .filter((id) => !covered.has(id))
      .map((id) => ({ words: faceName(geometry.places, id), faces: 1 })),
  ])
}

/** The face a name is, when it is a raw face id (any "f<n>" when the geometry is unknown). */
const faceIdOf = (name: string, geometry: LoadedGeometry | null): FaceId | null =>
  geometry === null
    ? /^f\d+$/.test(name)
      ? FaceIdSchema.make(name)
      : null
    : (faceNamed(geometry, name)?.id ?? null)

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
  const face = faceIdOf(s.name, geometry)
  if (face !== null) return geometry === null ? "1 face" : faceName(geometry.places, face)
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
const labelWords = (label: string, geometry: LoadedGeometry | null): string => {
  const face = faceIdOf(label, geometry)
  if (face === null) return label
  return geometry === null ? "a face" : faceName(geometry.places, face)
}

/** The two sides of a connection: "the steel block and the larger body". */
const sidesWords = (item: Item, geometry: LoadedGeometry | null): string =>
  "targets" in item
    ? item.targets
        .map((t) =>
          t.status === "lost"
            ? t.was
            : listWords(t.members.map((m) => labelWords(m.label, geometry))),
        )
        .join(" and ")
    : ""

const targetText = (item: Item, geometry: LoadedGeometry | null): string => {
  const target = item.target
  if (target === null) return sidesWords(item, geometry)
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
    const named =
      selector.by === "name" && base !== where && faceIdOf(selector.name, geometry) === null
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

/** A load's direction, with `say` for the faces it is taken from: "normal to …, into the part". */
const directionWith = (d: DirectionSpec, say: (target: TargetSelector) => string): string => {
  if (!isDirectionRef(d)) return formatDirection(d)
  const { by, target, reverse } = directionRefParts(d)
  const on = say(target)
  return by === "normal"
    ? `normal to ${on}, ${reverse ? "out of" : "into"} the part`
    : `along ${on}${reverse ? ", reversed" : ""}`
}

/** A load's direction as written: "−Z", "normal to the top of the base", "along hole1, reversed". */
export const directionText = (d: DirectionSpec, geometry: LoadedGeometry | null): string =>
  directionWith(d, (target) => selectorWords(target, geometry))

/** The words a load's short sentence is made of, with how it says a direction. */
const shortWords = (at: string, direction: (d: DirectionSpec) => string): LoadWords => ({
  at,
  way: "",
  direction,
  vector: formatVector,
  quantity: quantityWords,
  force: forceText,
})

/**
 * The item's sentence without its name or suppression, from where it acts (`on`) and how its
 * direction reads: "Force 500 N on the top of the base, −Z".
 */
const sentenceOf = (item: Item, on: string, direction: (d: DirectionSpec) => string): string => {
  if (item.kind === "support") return SUPPORT_STUDY[item.command.kind].short(on)
  if (item.kind === "refine") {
    const c = item.command
    return c.by === "around"
      ? `Mesh refinement ${quantityWords(c.size)} within ${ballWords(c.around)}`
      : `Mesh refinement ${quantityWords(c.size)} on ${on}`
  }
  if (item.kind === "load")
    return loadEntry(item.command).short(item.command, shortWords(on, direction))
  if (item.kind === "connector") return connectorStudyOf(item.command).short(item.command, on)
  if (item.kind === "thermal")
    return thermalStudyOf(item.command).short(item.command, on, quantityWords)
  // Every other item kind is said by its own entry in the kind registry; a connection by its sides.
  const between = item.kind === "contact"
  return `${capitalise(kindEntryOf(item.command).noun)}${on === "" ? "" : ` ${between ? "between" : "on"} ${on}`}`
}

/** The item's sentence for the tree and reports. */
const itemSentence = (item: Item, geometry: LoadedGeometry | null): string =>
  sentenceOf(item, targetText(item, geometry), (d) => directionText(d, geometry))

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
// History words: what a change names, for @loadpath/text's change sentences. Undo, redo and the
// activity feed show them to people, so they say places on the part and the names people gave
// items, never a set name, a geometry handle or an item's numbered label. This is where history
// words become PlainText (lint keeps `plainText` here).

/** What history words read a study against: its part, and the named sets a selector can name. */
export interface WordsContext {
  readonly geometry: LoadedGeometry | null
  readonly selections: readonly NamedSet[]
}

export const wordsContext = (study: Pick<Study, "geometry" | "selections">): WordsContext => ({
  geometry: study.geometry.status === "loaded" ? study.geometry.geometry : null,
  selections: study.selections,
})

/** What kind of place a geometry name is, without the part: "a hole", "the top face". */
const unplacedName = (s: NameSelector): string => {
  const [, faces, side] = /^(faces?)\.(top|bottom|[+-][XYZxyz])$/.exec(s.name) ?? []
  if (faces !== undefined && side !== undefined)
    return `the ${side === "top" || side === "bottom" ? side : side.toUpperCase()} ${faces}`
  if (/^f\d+$/.test(s.name)) return "1 face"
  if (/^hole\d+$/.test(s.name)) return "a hole"
  if (/^boss\d+$/.test(s.name)) return "a boss"
  if (/^(bolts|row)\d+$/.test(s.name)) return "a pattern of holes"
  if (/^pocket\d+$/.test(s.name)) return "a pocket"
  return "a named set"
}

/** A selector without the part it names: what kind of place it is, never the name it uses. */
const unplacedWords = (selector: TargetSelector): string => {
  switch (selector.by) {
    case "patch":
      return patchWordsOn(selector.patch, unplacedName(selector.patch.on))
    case "name":
      return unplacedName(selector)
    case "names":
      return selector.names.length === 1 && selector.names[0] !== undefined
        ? unplacedName(selector.names[0])
        : plural(selector.names.length, { one: "place", other: "places" })
    case "faces":
      return plural(selector.faces.length, { one: "face", other: "faces" })
    case "query":
      return "op" in selector.query ? "the faces a selector picks" : formatSelector(selector)
  }
}

/** Where a selector lands on the part now, in place words. */
const placeOf = (selector: TargetSelector, ctx: WordsContext): string => {
  const { geometry } = ctx
  if (geometry === null) return unplacedWords(selector)
  const members = resolveSelector(selector, { geometry, selections: ctx.selections })
  if (Result.isFailure(members)) return unplacedWords(selector)
  const where = facesPlace(geometry.places, membersFaces(members.success))
  return selector.by === "patch" ? patchWordsOn(selector.patch, where) : where
}

/** Where a target is, from its faces: a lost target says what it was on. */
const targetPlace = (target: Target, ctx: WordsContext): string => {
  if (target.status === "lost") return `${target.was} [target lost]`
  const { selector } = target
  const faces = targetFaces(target)
  // Faces picked one by one say each place with its count; anything else, the place it covers.
  const where =
    ctx.geometry === null
      ? unplacedWords(selector)
      : selector.by === "patch"
        ? patchWordsOn(selector.patch, facesPlace(ctx.geometry.places, faces))
        : selector.by === "faces"
          ? facesWords(faces, ctx.geometry)
          : facesPlace(ctx.geometry.places, faces)
  return target.status === "needs-confirmation" ? `${where} [target needs confirmation]` : where
}

const itemPlace = (item: Item, ctx: WordsContext): string =>
  item.target === null ? sidesWords(item, ctx.geometry) : targetPlace(item.target, ctx)

/** A load's direction in place words: "−Z", "normal to the top of the base, into the part". */
const plainDirection = (d: DirectionSpec, ctx: WordsContext): string =>
  directionWith(d, (target) => placeOf(target, ctx))

/** What a sentence calls an item of its kind: "fixed support", "force", "mesh refinement". */
const itemNoun = (item: Item): string => {
  if (item.kind === "support") return SUPPORT_STUDY[item.command.kind].noun
  if (item.kind === "load") return loadEntry(item.command).noun
  if (item.kind === "refine") return "mesh refinement"
  return kindEntryOf(item.command).noun.replace(/^an? /, "")
}

/** An item in a few words: its name, else "the fixed support", for a change that says where. */
export const itemCalled = (item: Item): PlainText =>
  plainText(item.command.name ?? `the ${itemNoun(item)}`)

/** Bodies by their words ("the steel strip and the larger body"), for a material set on them. */
export const bodiesCalled = (target: Target): PlainText =>
  plainText(listWords(target.members.map((m) => m.label)))

/** "the direction of Push", "the direction of the force", for a confirmed direction. */
export const directionCalled = (item: Item): PlainText =>
  plainText(`the direction of ${itemCalled(item)}`)

/**
 * "the direction was turned 0.0153° square to the hole's axis, to (0.9563, 0, −0.2924)": what a
 * bearing load acts along when the direction it was given was a little off square. The vector
 * keeps 4 significant digits, so it can be read back as given.
 */
export const turnedWords = (turned: number, to: Direction): PlainText =>
  plainText(
    `the direction was turned ${formatNumber((turned * 180) / Math.PI, 3)}° square to the hole's axis, to (${to.vector.map((c) => formatNumber(c)).join(", ")})`,
  )

/** A named set, for a change that says where it is. */
export const NAMED_SET: PlainText = plainText("the named set")

/** Its name, else "the force on the top of the base", "the mesh refinement within 4 mm of …". */
const itemReference = (item: Item, ctx: WordsContext): string => {
  if (item.command.name !== undefined) return item.command.name
  if (item.kind === "refine" && item.command.by === "around")
    return `the mesh refinement within ${ballWords(item.command.around)}`
  const on = itemPlace(item, ctx)
  const joins = item.kind === "contact" || item.kind === "connector"
  return on === ""
    ? `the ${itemNoun(item)}`
    : `the ${itemNoun(item)} ${joins ? "between" : "on"} ${on}`
}

/** An item as a history line names it. */
export const itemWords = (item: Item, ctx: WordsContext): ItemWords => ({
  name: item.command.name === undefined ? null : plainText(item.command.name),
  sentence: plainText(sentenceOf(item, itemPlace(item, ctx), (d) => plainDirection(d, ctx))),
  reference: plainText(itemReference(item, ctx)),
})

/** A field's value in words: a quantity as typed, a point or vector, the parts of a record. */
const valueWords = (raw: unknown): string => {
  if (Array.isArray(raw))
    return raw.every((n): n is number => typeof n === "number")
      ? formatVector(raw)
      : raw.map(valueWords).join(", ")
  if (typeof raw === "object" && raw !== null)
    return "text" in raw
      ? quantityWords({ text: String(raw.text) })
      : Object.entries(raw)
          .map(([k, v]) => `${k} ${valueWords(v)}`)
          .join(", ")
  return String(raw)
}

/** The text of one field of an item's command, in place words. */
const fieldText = (item: Item, field: string, ctx: WordsContext): string => {
  const raw: unknown = Reflect.get(item.command, field)
  if (field === "target") return itemPlace(item, ctx)
  if (field === "name") return item.command.name === undefined ? "none" : `“${item.command.name}”`
  if (raw === undefined) return "none"
  if (field === "direction" && item.kind === "load" && "direction" in item.command)
    return plainDirection(item.command.direction, ctx)
  if (field === "point" && item.kind === "load" && "point" in item.command) {
    const at = item.command.point
    return isPlacedPoint(at) ? placeOf(at.at, ctx) : point(at)
  }
  if (field === "around" && item.kind === "refine" && item.command.by === "around")
    return ballWords(item.command.around)
  return valueWords(raw)
}

/** One patched field of an item, before and after. */
export const fieldEdit = (
  before: Item,
  after: Item,
  field: string,
  ctx: WordsContext,
): FieldEdit => ({
  field: plainText(field),
  from: plainText(fieldText(before, field, ctx)),
  to: plainText(fieldText(after, field, ctx)),
})

/** Where a named set is, never its name: "the 8 bolt holes around the large bore". */
export const setPlace = (set: NamedSet, ctx: WordsContext): PlainText =>
  plainText(targetPlace(set.target, ctx))

/** The material's name for history: "Aluminium 6061-T6", "Delrin". */
export const materialWords = (material: Material): PlainText => plainText(material.properties.name)

/** The global mesh size as written: "auto", "fine", "2 mm". */
export const meshSizeWords = (size: MeshSize): PlainText =>
  plainText(size.preset ?? quantityWords(size.size))

/** The file a part came from, as it was opened: "bracket.step". */
export const fileWords = (path: string): PlainText => plainText(path)

/** A change of analysis type in words: the new type's title and the criteria it dropped. */
export const typeEdit = (to: string, dropped: readonly string[]): TypeEdit => ({
  to: plainText(to),
  dropped: dropped.map(plainText),
})

const plainOrNull = (s: string | null): PlainText | null => (s === null ? null : plainText(s))

/** A goal as history says it ("minimise mass"); null when there is none. */
export const goalWords = (goal: Goal | null | undefined): PlainText | null =>
  goal === null || goal === undefined ? null : plainText(goalText(goal))

const NONLINEAR_WORDS = {
  plasticity: "plasticity",
  largeDeformation: "large deformation",
  unload: "unloading after the load",
} as const

/** The nonlinear switches a study.set names (PRD H10): "Set plasticity off → on". */
const nonlinearEdits = (
  command: StudySet,
  before: Study["analysis"] | null,
): readonly { criterion: string; from: string | null; to: string | null }[] => {
  const input = command.analysis
  if (input === undefined) return []
  const was = before === null ? null : nonlinearOf(before)
  if (!("plasticity" in input || "largeDeformation" in input || "unload" in input)) return []
  const given = {
    plasticity: "plasticity" in input ? input.plasticity : undefined,
    largeDeformation: "largeDeformation" in input ? input.largeDeformation : undefined,
    unload: "unload" in input ? input.unload : undefined,
  }
  return Struct.keys(NONLINEAR_WORDS).flatMap((key) => {
    const to = given[key]
    if (to === undefined) return []
    const from = before === null ? null : (was?.[key] ?? false) ? "on" : "off"
    return [{ criterion: NONLINEAR_WORDS[key], from, to: to ? "on" : "off" }]
  })
}

/** The name and criteria a study.set names, `from` the study's values before it (null when unknown). */
export const criterionEdits = (
  command: StudySet,
  before: Pick<Study, "name" | "analysis" | "geometry"> | null,
): readonly CriterionEdit[] =>
  [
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
    ...nonlinearEdits(command, before?.analysis ?? null),
    ...(command.up === undefined
      ? []
      : [
          {
            criterion: "the view's up axis",
            from:
              before === null || before.geometry.status === "none"
                ? null
                : before.geometry.source.up,
            to: command.up,
          },
        ]),
  ].map((e) => ({
    criterion: plainText(e.criterion),
    from: plainOrNull(e.from),
    to: plainOrNull(e.to),
  }))

/** An item named only by its id, as a sentence for a command alone says it: "a load". */
const anItem = (id: ItemId): string => {
  return `a ${ITEM_STUDY[itemIdKind(id)].label.toLowerCase()}`
}

/**
 * A sentence for a command alone, without the study it changed: for history entries from study
 * files written before sentences were recorded. Without the part there are no place words, so it
 * says what kind of place a target is, never the name or id the command used.
 */
export const describeCommand = (command: MutatingCommand): string => {
  switch (command.cmd) {
    case "geometry.import":
      return changeText({
        kind: "geometry-imported",
        path: fileWords(command.path),
        replaced: null,
      })
    case "study.new":
      return changeText({ kind: "study-cleared" })
    case "selection.name":
      return changeText({
        kind: "set-named",
        place: plainText(unplacedWords(command.target)),
        was: null,
      })
    case "selection.remove":
      return "Removed a named set"
    case "selection.confirm":
      return "item" in command.target
        ? `Confirmed ${anItem(command.target.item)} after a re-import`
        : "Confirmed a named set after a re-import"
    case "material.assign":
      return "material" in command
        ? changeText({
            kind: "material-set",
            from: null,
            to: plainText(materialLibrary[command.material].name),
          })
        : `Set custom material ${command.custom.name}`
    case "support.add":
      return `Added ${SUPPORT_STUDY[command.kind].noun} on ${unplacedWords(command.target)}`
    case "load.add":
      return loadEntry(command).added(
        command,
        shortWords("target" in command ? unplacedWords(command.target) : "the whole part", (d) =>
          directionWith(d, unplacedWords),
        ),
      )
    case "mesh.set":
      return changeText({ kind: "mesh-sized", from: null, to: meshSizeWords(command.size) })
    case "mesh.refine":
      return command.by === "around"
        ? `Refined mesh to ${quantityWords(command.size)} within ${ballWords(command.around)}`
        : `Refined mesh to ${quantityWords(command.size)} on ${unplacedWords(command.target)}`
    case "study.set":
      return changeText({
        kind: "criteria-set",
        type:
          command.analysis === undefined
            ? null
            : typeEdit(ANALYSIS_TITLE[command.analysis.type], []),
        edits: criterionEdits(command, null),
      })
    case "study.goal":
      return changeText({ kind: "goal-set", from: null, to: goalWords(command.goal) })
    case "item.update":
      return `Updated ${anItem(command.id)}: ${Object.keys(command.patch).join(", ")}`
    case "item.remove":
      return `Removed ${anItem(command.id)}`
    case "item.suppress":
      return `${command.suppressed ? "Suppressed" : "Restored"} ${anItem(command.id)}`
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
 * "Claude (agent): Added fixed support on the 8 bolt holes around the large bore": the change
 * with its author (and who approved it, for a proposal), composed only for display. Code that
 * needs the change reads `sentence`.
 */
export const describeEntry = (entry: Recorded): string =>
  `${entry.author.name} (${entry.author.kind}${
    entry.approvedBy === undefined ? "" : `, approved by ${entry.approvedBy.name}`
  }): ${entry.sentence}`

// ---------------------------------------------------------------------------------------------
// Review note words: what a markup command did, for the change line and the activity feed. A
// note is named by where it was put, never by its id, and quotes what was written.

/** What a markup command did to a note, with the words it quotes. */
export type NoteChange =
  | { readonly did: "added" | "replied" | "rejected"; readonly quote: string }
  | { readonly did: "resolved" | "reopened" }

const NOTE_DID: { readonly [K in NoteChange["did"]]: string } = {
  added: "Added a note on",
  replied: "Replied to the note on",
  resolved: "Resolved the note on",
  rejected: "Rejected the note on",
  reopened: "Reopened the note on",
}

/** One line in curly quotes, cut at 60 characters. */
const quoteLine = (text: string): string => {
  const line = text.replace(/\s+/g, " ")
  return `“${line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line}”`
}

/** "Added a note on the right hole in the base: “M8 fits?”", "Resolved the note on Push". */
export const noteChangeWords = (anchor: StoredAnchor, change: NoteChange): PlainText =>
  plainText(
    `${NOTE_DID[change.did]} ${anchor.was}${"quote" in change ? `: ${quoteLine(change.quote)}` : ""}`,
  )

/** "in place of the free (unjoined) pair between …": what a connection set again replaced. */
export const replacingWords = (items: readonly Item[], ctx: WordsContext): PlainText =>
  plainText(`in place of ${items.map((item) => itemReference(item, ctx)).join(" and ")}`)
