import { type Problem, type SuggestedFix, type TargetRef, commandText } from "@loadpath/contracts"
import { itemLabel } from "./describe"
import {
  type Item,
  type NamedSet,
  type Study,
  type Target,
  type TargetOf,
  targetFaces,
} from "./model"
import { facesPlace } from "./places"

/*
 * study.check's problems for targets a re-import did not settle. Every one waiting for
 * confirmation is an error, so study.run (which refuses on any check error) never solves a guess;
 * a lost item is an error too (it applies to nothing). A lost named set nothing uses is a warning.
 * Messages say places in words; the fix carries the command an agent sends.
 */

const QUERY_FIX = `Run ${commandText({ cmd: "geometry.query" })} to see current names.`

/** Accept the best guess: the fix names no face, so it holds whatever the export numbers them. */
const confirmBest = (target: TargetRef): SuggestedFix => ({
  cmd: "selection.confirm",
  target,
  faces: "best",
})

/** "the right hole in the base", or "faces of the part" with no geometry to name them by. */
const guessWords = (study: Study, target: Target): string =>
  study.geometry.status === "loaded"
    ? facesPlace(study.geometry.geometry.places, targetFaces(target))
    : "the faces it was matched to"

/** The other candidates, in words, for the fix: "or the left hole in the base". */
const otherWords = (study: Study, target: TargetOf<"needs-confirmation">): string => {
  if (study.geometry.status !== "loaded") return ""
  const places = study.geometry.geometry.places
  const others = target.candidates.slice(1).map((c) => facesPlace(places, c.faces))
  return others.length === 0 ? "" : ` Other candidates: ${others.join("; ")}.`
}

const waiting = (
  study: Study,
  ref: TargetRef,
  name: string,
  target: TargetOf<"needs-confirmation">,
): Pick<Problem, "message" | "fix" | "command" | "faces"> => {
  const command = confirmBest(ref)
  return {
    message: `${name} was on ${target.was}; after the part changed its best match is ${guessWords(study, target)}, but the match is not certain, so it waits for confirmation.`,
    fix: `Confirm the best match with ${commandText(command)}, or say where it belongs with a selector in "faces" (e.g. {"query": {"kind": "hole", "near": [x, y, z], "count": 1}}).${otherWords(study, target)}`,
    command,
    faces: [...targetFaces(target)],
  }
}

/** The named set an item follows, when that set itself waits: confirming the set settles both. */
const waitingSetOf = (study: Study, target: Target): NamedSet | undefined => {
  const s = target.selector
  const names = s.by === "name" ? [s.name] : s.by === "names" ? s.names.map((n) => n.name) : []
  return study.selections.find((set) => set.target.status !== "ok" && names.includes(set.name))
}

const itemProblem = (study: Study, item: Item & { readonly target: Target }): Problem | null => {
  const target = item.target
  const base = { code: "SelectorUnresolved", severity: "error", items: [item.id] } as const
  const label = `${itemLabel(item)} (${item.id})`
  switch (target.status) {
    case "ok":
      return null
    case "lost": {
      const command: SuggestedFix = { cmd: "item.remove", id: item.id }
      return {
        ...base,
        message: `${label} lost its faces when the part changed: it was on ${target.was}, which the new part no longer has, so it applies to nothing.`,
        fix: `Put it on the faces it belongs on now with selection.confirm, target {"item": "${item.id}"} and those faces in "faces", or remove it with ${commandText(command)}. ${QUERY_FIX}`,
        faces: [...targetFaces(target)],
        command,
      }
    }
    case "needs-confirmation": {
      const set = waitingSetOf(study, target)
      if (set !== undefined && set.target.status === "needs-confirmation") {
        const command = confirmBest({ selection: set.name })
        return {
          ...base,
          message: `${label} follows the named set "${set.name}", which waits for confirmation after the part changed.`,
          fix: `Confirm the set; ${item.id} follows it: ${commandText(command)}.`,
          command,
          faces: [...targetFaces(target)],
        }
      }
      return { ...base, ...waiting(study, { item: item.id }, label, target) }
    }
  }
}

const setProblem = (study: Study, set: NamedSet): Problem | null => {
  const target = set.target
  const name = `Named set "${set.name}"`
  switch (target.status) {
    case "ok":
      return null
    case "lost": {
      const command: SuggestedFix = { cmd: "selection.remove", name: set.name }
      return {
        code: "SelectorUnresolved",
        severity: "warning",
        message: `${name} lost its faces when the part changed: it was on ${target.was}.`,
        fix: `Put it on the faces it belongs on now with selection.confirm, target {"selection": "${set.name}"} and those faces in "faces", or delete it with ${commandText(command)}. ${QUERY_FIX}`,
        faces: [...targetFaces(target)],
        command,
      }
    }
    case "needs-confirmation":
      return {
        code: "SelectorUnresolved",
        severity: "error",
        ...waiting(study, { selection: set.name }, name, target),
      }
  }
}

/** The faces a load's direction is taken from, left waiting or lost by a re-import. */
const referenceProblem = (study: Study, item: Item, reference: Target): Problem | null => {
  const label = `The direction of ${itemLabel(item)} (${item.id})`
  const base = { code: "SelectorUnresolved", severity: "error", items: [item.id] } as const
  switch (reference.status) {
    case "ok":
      return null
    case "lost":
      return {
        ...base,
        message: `${label} was taken from ${reference.was}, which the new part no longer has, so the load has no direction.`,
        fix: `Take it from faces the part has now with item.update, e.g. ${commandText({ cmd: "item.update", id: item.id, patch: { direction: { normal: "face.top" } } })}, or give an axis such as "-Z". ${QUERY_FIX}`,
        faces: [...targetFaces(reference)],
      }
    case "needs-confirmation":
      return { ...base, ...waiting(study, { item: item.id, of: "direction" }, label, reference) }
  }
}

/** A problem for every target a re-import left waiting or lost: named sets first, then items. */
export const rematchChecks = (study: Study): readonly Problem[] => [
  ...study.selections.flatMap((s) => {
    const p = setProblem(study, s)
    return p === null ? [] : [p]
  }),
  ...study.items.flatMap((item) => {
    if (item.suppressed || item.target === null) return []
    const p = itemProblem(study, { ...item, target: item.target })
    const r =
      "reference" in item && item.reference !== undefined
        ? referenceProblem(study, item, item.reference)
        : null
    return [...(p === null ? [] : [p]), ...(r === null ? [] : [r])]
  }),
]
