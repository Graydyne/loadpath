import {
  type MaterialFinding,
  type Problem,
  type SuggestedFix,
  commandText,
  implausibleMaterial,
  impossibleMaterial,
} from "@loadpath/contracts"
import type { Study } from "./model"

/*
 * A custom material's values against what its name says and what any solid has (spec 51 §3.1).
 * The rules live in contracts (material-sanity.ts), where the custom-material schema refuses the
 * impossible ones; here they become study.check problems.
 */

const commandOf = (f: MaterialFinding): SuggestedFix | undefined =>
  f.library !== undefined
    ? { cmd: "material.assign", material: f.library }
    : f.corrected !== undefined
      ? { cmd: "material.assign", custom: f.corrected }
      : undefined

const problemOf = (f: MaterialFinding, severity: Problem["severity"]): Problem => {
  const command = commandOf(f)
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
export const materialChecks = (study: Study): readonly Problem[] => {
  const command = study.material?.command
  if (command === undefined || !("custom" in command)) return []
  const impossible = impossibleMaterial(command.custom)
  if (impossible !== null) return [problemOf(impossible, "error")]
  return implausibleMaterial(command.custom).map((f) => problemOf(f, "warning"))
}
