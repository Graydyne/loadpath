import { type SuggestedFix, materialLibrary, unitWords } from "@loadpath/contracts"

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
    "custom" in f ? "Use the corrected value" : `Use ${materialLibrary[f.material].name}`,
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

/** "Use a finer mesh", "Refine here", "Set a target". */
export function fixLabel(fix: SuggestedFix): string {
  const label = LABEL[fix.cmd] as (f: SuggestedFix) => string
  return label(fix)
}
