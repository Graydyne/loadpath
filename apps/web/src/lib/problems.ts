import type { FreeMotion, Problem } from "@loadpath/contracts"
import { useUi, type Editor } from "../state/ui-store"
import { runCommand } from "./commands"

/*
 * Pre-solve problems as people read them. A Problem's `message` and `fix` are written for agents
 * (item ids, coordinates, command JSON); the UI phrases each code here from its structured
 * fields and the tree's labels, and every view that lists problems uses this one module.
 */

const list = (words: readonly string[]): string =>
  words.length <= 1
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`

/** What problemText needs from the study: the items' tree labels. */
export interface Labelled {
  readonly items: readonly { readonly id: string; readonly label: string }[]
}

const labelOf = (snap: Labelled, id: string | undefined): string | null =>
  id === undefined ? null : (snap.items.find((i) => i.id === id)?.label ?? null)

/** "slide along Y and Z and turn about X". */
function motionText(motions: readonly FreeMotion[]): string {
  const part = (kind: FreeMotion["kind"], verb: string, prep: string) => {
    const ms = motions.filter((m) => m.kind === kind)
    if (ms.length === 0) return null
    const named = [...new Set(ms.flatMap((m) => (m.axis ? [m.axis] : [])))]
    const tilted = ms.some((m) => m.axis === null)
    const axes = [...named, ...(tilted ? ["a tilted axis"] : [])]
    return `${verb} ${prep} ${list(axes)}`
  }
  return list(
    [part("slide", "slide", "along"), part("turn", "turn", "about")].filter(
      (x): x is string => x !== null,
    ),
  )
}

/** One short sentence for a problem, naming items by their tree labels. */
export function problemText(p: Problem, snap: Labelled): string {
  const first = labelOf(snap, p.items?.[0])
  switch (p.code) {
    case "NoGeometry":
      return "No part is open."
    case "NoMaterial":
      return "No material is assigned."
    case "NoSupports":
      return "Nothing holds the part. Add a fixture."
    case "NoLoads":
      return "No loads are applied. Add an external load."
    case "UnderConstrained": {
      const names = (p.items ?? []).flatMap((id) => labelOf(snap, id) ?? [])
      const who = names.length > 0 ? list(names) : "The fixtures"
      const verb = names.length === 1 ? "lets" : "let"
      return p.motions && p.motions.length > 0
        ? `${who} ${verb} the part ${motionText(p.motions)}.`
        : `${who} ${verb} the part move freely.`
    }
    case "FreeBody":
      return "One body has no fixture, so nothing holds it."
    case "SelectorUnresolved":
      if (first === null) return p.message
      return /lost/.test(p.message)
        ? `${first} lost its faces when the part changed.`
        : `${first} was re-matched after the part changed. Check its faces.`
    case "SuspiciousMagnitude":
      return `${first ?? "A load"} looks far too large. Check its unit.`
    case "SlidingNeedsPlane":
      return `${first ?? "A Roller/Slider"} holds curved faces; it needs flat ones.`
    case "TargetNotCylindrical":
      return `${first ?? "An item"} needs cylindrical faces such as holes.`
    case "LoadOnSupportedFace": {
      const support = labelOf(snap, p.items?.[1])
      return `${first ?? "A load"} acts on faces ${support ?? "a fixture"} holds, so it stresses nothing.`
    }
  }
}

const editorFor = (id: string): Editor | null =>
  id.startsWith("support")
    ? { kind: "fixture", itemId: id }
    : id.startsWith("load")
      ? { kind: "load", itemId: id }
      : id.startsWith("refine")
        ? { kind: "refine", itemId: id }
        : null

/** The action that fixes a problem, as a button: its label and what it does. */
export function problemFix(
  p: Problem,
): { readonly label: string; readonly run: () => void } | null {
  const ui = useUi.getState()
  switch (p.code) {
    case "NoGeometry":
      return { label: "Open sample", run: () => runCommand("geometry.sample") }
    case "NoMaterial":
      return { label: "Add material", run: () => ui.openEditor({ kind: "material" }) }
    case "NoSupports":
    case "UnderConstrained":
    case "FreeBody":
      return { label: "Add fixture", run: () => runCommand("fixture.advisor") }
    case "NoLoads":
      return { label: "Add load", run: () => runCommand("load.advisor") }
    default: {
      const editor = p.items?.[0] === undefined ? null : editorFor(p.items[0])
      return editor ? { label: "Edit", run: () => ui.openEditor(editor) } : null
    }
  }
}
