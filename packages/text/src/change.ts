/*
 * What one applied command changed, as typed facts, and the history sentence for each. The study
 * decides what changed and the words for its own values (an item's label and sentence, a target
 * in place words); this module decides how a change reads, so every history line has one source.
 */

/** An item as a history line names it: "Force-1", and "Force 500 N on face.top, −Z". */
export interface ItemWords {
  readonly label: string
  readonly sentence: string
}

/** One field of an item, before and after, in the words the study tree uses. */
export interface FieldEdit {
  readonly field: string
  readonly from: string
  readonly to: string
}

/** A study criterion: `from` null when none was set (or it is not known), `to` null when cleared. */
export interface CriterionEdit {
  /** "name", "target safety factor", "max displacement", "minimum frequency", … */
  readonly criterion: string
  readonly from: string | null
  readonly to: string | null
}

/** A change of analysis type: the new type's title and the criteria it could not keep, in words. */
export interface TypeEdit {
  readonly to: string
  readonly dropped: readonly string[]
}

export type ChangeFact =
  /** `replaced`: the path of the geometry this replaced, null when there was none or the same. */
  | { readonly kind: "geometry-imported"; readonly path: string; readonly replaced: string | null }
  | { readonly kind: "study-cleared" }
  /** `target`: what the set now names, in words. */
  | {
      readonly kind: "set-named"
      readonly name: string
      readonly target: string
      readonly replaced: boolean
    }
  | { readonly kind: "set-removed"; readonly name: string }
  /** selection.confirm: `what` (an item label or named set) settled on `place`, in words. */
  | { readonly kind: "confirmed"; readonly what: string; readonly place: string }
  | { readonly kind: "material-set"; readonly from: string | null; readonly to: string }
  | { readonly kind: "mesh-sized"; readonly from: string | null; readonly to: string }
  /** study.set: `type` when the analysis type changed, then each criterion it set. */
  | {
      readonly kind: "criteria-set"
      readonly type: TypeEdit | null
      readonly edits: readonly CriterionEdit[]
    }
  | { readonly kind: "added"; readonly item: ItemWords }
  | { readonly kind: "edited"; readonly item: ItemWords; readonly fields: readonly FieldEdit[] }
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

/** The history sentence for a change, without its author: "Updated Force-1: 500 N → 750 N". */
export const changeText = (fact: ChangeFact): string => {
  switch (fact.kind) {
    case "geometry-imported":
      return fact.replaced === null
        ? `Imported geometry ${fact.path}`
        : `Replaced geometry ${fact.replaced} with ${fact.path}`
    case "study-cleared":
      return "Started a new study on the same part"
    case "set-named":
      return fact.replaced
        ? `Changed named set "${fact.name}" to ${fact.target}`
        : `Named ${fact.target} as "${fact.name}"`
    case "set-removed":
      return `Removed named set "${fact.name}"`
    case "confirmed":
      return `Confirmed ${fact.what} on ${fact.place}`
    case "material-set":
      return fact.from === null || fact.from === fact.to
        ? `Set material ${fact.to}`
        : `Changed material: ${fact.from} → ${fact.to}`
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
    case "added":
      return `Added ${fact.item.label}: ${lowerFirst(fact.item.sentence)}`
    case "edited":
      return `Updated ${fact.item.label}: ${fact.fields.map(fieldText).join(", ")}`
    case "removed":
      return `Removed ${fact.item.label} (${lowerFirst(fact.item.sentence)})`
    case "suppressed":
      return `${fact.suppressed ? "Suppressed" : "Restored"} ${fact.item.label}`
  }
}
