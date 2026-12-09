import {
  type StandardsSnapshot,
  STANDARD_FACTOR_CRITERION,
  companyMinimum,
  formatNumber,
  standardsTitle,
} from "@loadpath/contracts"
import { Struct } from "effect"

/*
 * The company standards in study_snapshot's text: which apply and what they ask, so an agent
 * sets the study up to meet them. The JSON snapshot carries the same rules whole
 * (standards.inForce.rules), the company materials' values with them.
 */

const FACTOR_KINDS = Struct.keys(STANDARD_FACTOR_CRITERION)

/** The lines for the snapshot; none when no standards file was found. */
export const standardsLines = (standards: StandardsSnapshot): string[] => {
  const s = standards.inForce
  const changed = standards.changed === null ? [] : [standards.changed]
  if (s.state === "none") return changed
  if (s.state === "error")
    return [
      `Company standards: none applied (file has an error). ${s.message} ${s.fix}`,
      ...changed,
    ]
  const { rules } = s
  const minimums = FACTOR_KINDS.flatMap((kind) => {
    const min = companyMinimum(rules, kind)
    return min === null ? [] : [`${formatNumber(min)} ${kind}`]
  })
  const asks = [
    minimums.length === 0
      ? null
      : `minimum safety factor ${minimums.join(", ")} (the target when the study sets none)`,
    rules.require?.meshConvergence === true ? "a mesh-convergence study (study.converge)" : null,
    rules.require?.trust === undefined ? null : `${rules.require.trust} results`,
    rules.mesh?.maxElementSize === undefined
      ? null
      : `mesh at most ${rules.mesh.maxElementSize.text}`,
    rules.materials?.forbid === undefined || rules.materials.forbid.length === 0
      ? null
      : `not ${rules.materials.forbid.join(", ")}`,
  ].filter((a) => a !== null)
  const company = rules.materials?.company ?? []
  return [
    `Company standards: ${standardsTitle(s.stamp)}, from ${s.path}${asks.length === 0 ? "." : `: ${asks.join("; ")}.`}`,
    ...(company.length === 0
      ? []
      : [
          `Company materials (assign with material.assign custom, values as given): ${company
            .map(
              (m) =>
                `${m.name}: E ${m.E.text}, nu ${m.nu}, density ${m.density.text}, yield ${m.yield.text}, source "${m.source}"`,
            )
            .join("; ")}.`,
        ]),
    ...changed,
  ]
}
