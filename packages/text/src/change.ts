import type { PlainText } from "./plain.ts"

/*
 * What one applied command changed, as typed facts, and the history sentence for each. The study
 * decides what changed and the words for its own values (an item's name and sentence, a target
 * in place words); this module decides how a change reads, so every history line has one source.
 *
 * Undo, redo and the activity feed show these sentences to people, so every word in a fact is
 * PlainText: the compiler refuses a set name, a geometry handle, a face id or an item id.
 */

/**
 * An item as a history line names it. `name` is the name someone gave it ("Bolt holes"), null
 * when it has none; `sentence` says all of it ("Force 500 N on the top of the base, −Z");
 * `reference` points at it in a few words: its name, else "the force on the top of the base".
 */
export interface ItemWords {
  readonly name: PlainText | null
  readonly sentence: PlainText
  readonly reference: PlainText
}

/** One field of an item, before and after, in the words the study tree uses. */
export interface FieldEdit {
  readonly field: PlainText
  readonly from: PlainText
  readonly to: PlainText
}

/** A study criterion: `from` null when none was set (or it is not known), `to` null when cleared. */
export interface CriterionEdit {
  /** "name", "target safety factor", "max displacement", "minimum frequency", … */
  readonly criterion: PlainText
  readonly from: PlainText | null
  readonly to: PlainText | null
}

/** A change of analysis type: the new type's title and the criteria it could not keep, in words. */
export interface TypeEdit {
  readonly to: PlainText
  readonly dropped: readonly PlainText[]
}

export type ChangeFact =
  /** `replaced`: the file this replaced, null when there was none or the same. */
  | {
      readonly kind: "geometry-imported"
      readonly path: PlainText
      readonly replaced: PlainText | null
    }
  | { readonly kind: "study-cleared" }
  /** `place`: where the set is now; `was`: where it was, null for a new set. */
  | { readonly kind: "set-named"; readonly place: PlainText; readonly was: PlainText | null }
  | { readonly kind: "set-removed"; readonly place: PlainText }
  /** selection.confirm: `what` (an item, a named set) settled on `place`. */
  | { readonly kind: "confirmed"; readonly what: PlainText; readonly place: PlainText }
  | { readonly kind: "material-set"; readonly from: PlainText | null; readonly to: PlainText }
  /** material.assign with a target: `bodies` in words ("the steel strip"). */
  | { readonly kind: "body-material-set"; readonly bodies: PlainText; readonly to: PlainText }
  | { readonly kind: "mesh-sized"; readonly from: PlainText | null; readonly to: PlainText }
  /** study.set: `type` when the analysis type changed, then each criterion it set. */
  | {
      readonly kind: "criteria-set"
      readonly type: TypeEdit | null
      readonly edits: readonly CriterionEdit[]
    }
  /** study.goal: the goal before and after ("minimise mass"), null when none. */
  | { readonly kind: "goal-set"; readonly from: PlainText | null; readonly to: PlainText | null }
  /** `note`: what the study changed in what it was given, e.g. a direction turned square. */
  | { readonly kind: "added"; readonly item: ItemWords; readonly note?: PlainText }
  | {
      readonly kind: "edited"
      readonly item: ItemWords
      readonly fields: readonly FieldEdit[]
      readonly note?: PlainText
    }
  | { readonly kind: "removed"; readonly item: ItemWords }
  | { readonly kind: "suppressed"; readonly item: ItemWords; readonly suppressed: boolean }

const capitalise = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`
const lowerFirst = (s: string): string => `${s.charAt(0).toLowerCase()}${s.slice(1)}`

/** "set X 2", "changed X: 2 → 3", "cleared X (was 3)". */
const criterionText = ({ criterion, from, to }: CriterionEdit): string => {
  if (to === null)
    return from === null ? `cleared ${criterion}` : `cleared ${criterion} (was ${from})`
  return from === null || from === to
    ? `set ${criterion} ${to}`
    : `changed ${criterion}: ${from} → ${to}`
}

/** "changed the study to Frequency (dropped the 2 safety factor target)". */
const typeText = ({ to, dropped }: TypeEdit): string =>
  `changed the study to ${to}${dropped.length === 0 ? "" : ` (dropped ${dropped.join(" and ")})`}`

/** "500 N → 750 N" for the value; "direction −Z → +X" for every other field. */
const fieldText = ({ field, from, to }: FieldEdit): string => {
  const change = from === to ? `${to} (unchanged)` : `${from} → ${to}`
  return field === "value" ? change : `${field} ${change}`
}

/** "Bolt holes: fixed support on …" for a named item, "fixed support on …" for one without. */
const itemText = ({ name, sentence }: ItemWords): string =>
  name === null ? lowerFirst(sentence) : `${name}: ${lowerFirst(sentence)}`

const noteText = (note: PlainText | undefined): string => (note === undefined ? "" : `; ${note}`)

/** The history sentence for a change, without its author: "Updated the force on …: 500 N → 750 N". */
export const changeText = (fact: ChangeFact): string => {
  switch (fact.kind) {
    case "geometry-imported":
      return fact.replaced === null
        ? `Imported geometry ${fact.path}`
        : `Replaced geometry ${fact.replaced} with ${fact.path}`
    case "study-cleared":
      return "Started a new study on the same part"
    case "set-named":
      if (fact.was === null) return `Named a set of faces: ${fact.place}`
      return fact.was === fact.place
        ? `Named a set of faces again: ${fact.place}`
        : `Moved a named set from ${fact.was} to ${fact.place}`
    case "set-removed":
      return `Removed the named set of ${fact.place}`
    case "confirmed":
      return `Confirmed ${fact.what} on ${fact.place}`
    case "material-set":
      return fact.from === null || fact.from === fact.to
        ? `Set material ${fact.to}`
        : `Changed material: ${fact.from} → ${fact.to}`
    case "body-material-set":
      return `Set ${fact.bodies} to ${fact.to}`
    case "mesh-sized":
      return fact.from === null || fact.from === fact.to
        ? `Set mesh size ${fact.to}`
        : `Changed mesh size: ${fact.from} → ${fact.to}`
    case "criteria-set":
      return capitalise(
        [
          ...(fact.type === null ? [] : [typeText(fact.type)]),
          ...fact.edits.map(criterionText),
        ].join("; "),
      )
    case "goal-set":
      if (fact.to === null)
        return fact.from === null ? "Cleared the goal" : `Cleared the goal (was ${fact.from})`
      return fact.from === null || fact.from === fact.to
        ? `Set the goal: ${fact.to}`
        : `Changed the goal: ${fact.from} → ${fact.to}`
    case "added":
      return `Added ${itemText(fact.item)}${noteText(fact.note)}`
    case "edited":
      return `Updated ${fact.item.reference}: ${fact.fields.map(fieldText).join(", ")}${noteText(fact.note)}`
    case "removed":
      return fact.item.name === null
        ? `Removed ${itemText(fact.item)}`
        : `Removed ${fact.item.name} (${lowerFirst(fact.item.sentence)})`
    case "suppressed":
      return `${fact.suppressed ? "Suppressed" : "Restored"} ${fact.item.reference}`
  }
}
