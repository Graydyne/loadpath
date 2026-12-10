import { type FaceId, FaceIdSchema, type SuggestedFix, unitWords } from "@loadpath/contracts"

/*
 * A SuggestedFix is a setup command the server attaches to a check, a singular spot or the
 * verdict. People see it as one verb phrase and run it with a click; the command and its JSON
 * stay out of sight. One entry per command id, so a new command does not compile without a name.
 */

type Fix<K extends SuggestedFix["cmd"]> = Extract<SuggestedFix, { readonly cmd: K }>

const LABEL: { readonly [K in SuggestedFix["cmd"]]: (fix: Fix<K>) => string } = {
  "geometry.import": (f) =>
    f.units === undefined ? "Import the part again" : `Read as ${unitWords(f.units)}`,
  "study.new": () => "Start a new study",
  "selection.name": () => "Name these faces",
  "selection.remove": () => "Remove the named set",
  "selection.confirm": () => "Confirm the best match",
  "material.assign": (f) =>
    "custom" in f ? "Use the corrected value" : "Use the library material",
  "support.add": () => "Add a fixture",
  "load.add": () => "Add a load",
  "mesh.set": (f) =>
    f.size === "fine"
      ? "Use a finer mesh"
      : f.size === "coarse"
        ? "Use a coarser mesh"
        : "Change the mesh size",
  "mesh.refine": () => "Refine here",
  "study.set": (f) =>
    "targetSafetyFactor" in f || "maxDisplacement" in f ? "Set a target" : "Rename the study",
  "study.goal": (f) => (f.goal === null ? "Clear the goal" : "Set the goal"),
  "item.update": () => "Edit the item",
  "item.remove": () => "Remove the item",
  "item.suppress": () => "Suppress the item",
  "contact.set": () => "Set how the parts touch",
  "connector.add": () => "Add a connector",
  "thermal.add": () => "Add a thermal condition",
  "shell.set": () => "Model it as a shell",
  "beam.set": () => "Model it as a beam",
  "body.idealise": () => "Idealise the body",
}

/**
 * The faces a fix names outright (a `{faces}` target), for showing them on the part while its
 * check is hovered; none when it names no target or names one by words.
 */
export function fixFaces(fix: SuggestedFix): readonly FaceId[] {
  const target = "target" in fix ? fix.target : undefined
  return typeof target === "object" && target !== null && "faces" in target
    ? target.faces.map((f) => FaceIdSchema.make(f))
    : []
}

/** "Use a finer mesh", "Refine here", "Set a target". */
export function fixLabel(fix: SuggestedFix): string {
  const label = LABEL[fix.cmd] as (f: SuggestedFix) => string
  return label(fix)
}
