import type { SuggestedFix } from "@loadpath/contracts"

/*
 * A SuggestedFix is a setup command the server attaches to a check, a singular spot or the
 * verdict. People see it as one verb phrase and run it with a click; the command and its JSON
 * stay out of sight. One entry per command id, so a new command does not compile without a name.
 */

type Fix<K extends SuggestedFix["cmd"]> = Extract<SuggestedFix, { readonly cmd: K }>

const LABEL: { readonly [K in SuggestedFix["cmd"]]: (fix: Fix<K>) => string } = {
  "geometry.import": () => "Import the part again",
  "study.new": () => "Start a new study",
  "selection.name": () => "Name these faces",
  "selection.remove": () => "Remove the named set",
  "selection.confirm": () => "Confirm the best match",
  "material.assign": () => "Assign a material",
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
}

/** "Use a finer mesh", "Refine here", "Set a target". */
export function fixLabel(fix: SuggestedFix): string {
  const label = LABEL[fix.cmd] as (f: SuggestedFix) => string
  return label(fix)
}
