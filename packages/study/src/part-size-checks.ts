import {
  type Problem,
  type SuggestedFix,
  commandText,
  partSizeFinding,
  unitWords,
} from "@loadpath/contracts"
import type { Study } from "./model"

/**
 * G1 (spec 51): a part whose bounding box is outside 1 mm to 20 m across is more likely a units
 * mistake than a real part. A warning: a 32 m beam is a real part. When one reading of the
 * file's lengths brings it into the band, the fix re-imports the file with that `units`, and the
 * re-import re-matches supports and loads to their faces.
 */
export const partSizeChecks = (study: Study): readonly Problem[] => {
  if (study.geometry.status !== "loaded") return []
  const { source } = study.geometry.geometry.index
  // A file already read in a chosen unit is judged in that unit.
  const finding = partSizeFinding(
    study.geometry.geometry.diagonal,
    source.readAs ?? source.declaredUnit,
  )
  if (finding === null) return []
  const path = study.geometry.source.path
  const [only, ...others] = finding.readAs
  if (only === undefined)
    return [
      {
        code: "SuspiciousPartSize",
        severity: "warning",
        message: finding.message,
        fix: `If the size is right, carry on. If not, export the part again in mm and re-import it: ${commandText({ cmd: "geometry.import", path })}.`,
      },
    ]
  const command: SuggestedFix = { cmd: "geometry.import", path, units: only }
  return [
    {
      code: "SuspiciousPartSize",
      severity: "warning",
      message: finding.message,
      fix:
        others.length === 0
          ? `Re-import it reading its lengths as ${unitWords(only)}: ${commandText(command)}.`
          : `Re-import it with the unit it was drawn in, e.g. ${commandText(command)}.`,
      ...(others.length === 0 ? { command } : {}),
    },
  ]
}
