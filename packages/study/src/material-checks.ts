import {
  type MaterialFinding,
  type Problem,
  type Selector,
  type SuggestedFix,
  commandText,
  implausibleMaterial,
  impossibleMaterial,
  nonlinearOf,
} from "@loadpath/contracts"
import { studyMaterials } from "./bodies"
import { selectorJson } from "./expect-words"
import type { Study } from "./model"

/*
 * A custom material's values against what its name says and what any solid has (spec 51 §3.1).
 * The rules live in contracts (material-sanity.ts), where the custom-material schema refuses the
 * impossible ones; here they become study.check problems.
 */

/** The material again with the finding fixed, for the same bodies (`target`) as before. */
const commandOf = (f: MaterialFinding, target: Selector | undefined): SuggestedFix | undefined => {
  const forBodies = target === undefined ? {} : { target: selectorJson(target) }
  return f.library !== undefined
    ? { cmd: "material.assign", material: f.library, ...forBodies }
    : f.corrected !== undefined
      ? { cmd: "material.assign", custom: f.corrected, ...forBodies }
      : undefined
}

const problemOf = (
  f: MaterialFinding,
  severity: Problem["severity"],
  target: Selector | undefined,
): Problem => {
  const command = commandOf(f, target)
  const fix =
    command === undefined
      ? `Check the ${f.field === "nu" ? "Poisson's ratio" : f.field} and assign the material again.`
      : f.library !== undefined
        ? `Use the library material, whose values are cited: ${commandText(command)}.`
        : `Assign it with the corrected ${f.field === "nu" ? "Poisson's ratio" : f.field}: ${commandText(command)}.`
  return {
    code: "SuspiciousMaterial",
    severity,
    message: f.message,
    fix,
    ...(command === undefined ? {} : { command }),
  }
}

/**
 * A custom material's problems: an error for a value no solid has (a study saved before
 * material.assign refused it, spec 51 S1), else a warning for each implausible value. A library
 * material's values are cited and checked by the library's own tests.
 */
export const materialChecks = (study: Study): readonly Problem[] =>
  studyMaterials(study).flatMap(({ command }): readonly Problem[] => {
    if (!("custom" in command)) return []
    const impossible = impossibleMaterial(command.custom)
    if (impossible !== null) return [problemOf(impossible, "error", command.target)]
    return implausibleMaterial(command.custom).map((f) => problemOf(f, "warning", command.target))
  })

/**
 * A study with plasticity needs a true stress-strain curve, with its source, for every material
 * it solves with: one without is refused, never given an invented curve (PRD H10).
 */
export const plasticChecks = (study: Study): readonly Problem[] => {
  if (nonlinearOf(study.analysis)?.plasticity !== true) return []
  return studyMaterials(study).flatMap(({ properties }): readonly Problem[] => {
    if (properties.plastic !== undefined) return []
    const off: SuggestedFix = {
      cmd: "study.set",
      analysis: { type: "static", plasticity: false },
    }
    return [
      {
        code: "PlasticCurveMissing",
        severity: "error",
        message: `${properties.name} has no true stress-strain curve, so it cannot yield in this study: Loadpath never makes one up.`,
        fix: `Give it a curve with its source in material.assign's custom values, e.g. "plastic": {"points": [{"stress": "<true stress at first yield>", "strain": 0}, {"stress": "<true stress>", "strain": 0.05}], "source": "<test report or handbook figure>"}; or turn plasticity off with ${commandText(off)}.`,
        command: off,
      },
    ]
  })
}
