import type { CommandName, FaceId } from "@loadpath/contracts"

/**
 * What an agent is doing, as a short present-tense phrase for the agent cursor. One entry per
 * command (the Record makes a missing one a type error); command ids never reach the screen.
 */
export const AGENT_PHRASE: Readonly<Record<CommandName, string>> = {
  "geometry.import": "opening a part",
  "selection.name": "naming faces",
  "selection.remove": "removing a named set",
  "study.new": "starting a study",
  "material.assign": "assigning a material",
  "support.add": "adding a fixture",
  "load.add": "adding a load",
  "mesh.set": "setting the mesh",
  "mesh.refine": "refining the mesh",
  "study.set": "changing study settings",
  "item.update": "editing an item",
  "item.remove": "deleting an item",
  "item.suppress": "suppressing an item",
  "geometry.query": "looking at",
  "study.check": "checking the study",
  "study.run": "running the study",
  "results.summary": "reading the results",
  "results.probe": "probing",
  "results.render": "drawing the results",
  "study.sweep": "running a sweep",
  "report.export": "exporting the report",
  "study.save": "saving the study",
  "study.open": "opening a study",
  "history.undo": "undoing a change",
  "history.redo": "redoing a change",
  "agents.pause": "pausing agents",
  "study.cancel": "cancelling the run",
}

/**
 * "adding a fixture on base.top", "looking at 2 faces", "reading the results". The place is the
 * smallest name that covers every face (a feature like hole1 or a named set the user chose),
 * else a count; "looking at" and "probing" take the place as their object.
 */
export function agentPhrase(
  cmd: CommandName,
  faces: readonly FaceId[],
  names: readonly { readonly name: string; readonly faces: readonly FaceId[] }[],
): string {
  const verb = AGENT_PHRASE[cmd]
  const object = verb === "looking at" || verb === "probing"
  if (faces.length === 0) return object ? (verb === "probing" ? verb : "looking at the part") : verb
  const named = names
    .filter((n) => faces.every((f) => n.faces.includes(f)))
    .toSorted((a, b) => a.faces.length - b.faces.length)[0]
  const place = named?.name ?? (faces.length === 1 ? "a face" : `${faces.length} faces`)
  return object ? `${verb} ${place}` : `${verb} on ${place}`
}
