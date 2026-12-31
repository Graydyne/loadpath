import {
  type MeshStudy,
  type ResultSummary,
  type StaticSummary,
  formatFactor,
  staticSummaryOf,
} from "@loadpath/contracts"
import { formatMeshStudy, leadQuantity, meshBandSentence } from "@loadpath/text"
import { badgeOf, concluded, trustedVerdict } from "./verdict"

/*
 * A mesh study's place in a static summary (spec 33 §5): the `meshIndependence` check, the band
 * in the verdict's detail, one sentence on the convergence check, and the badge and status they
 * imply. Criteria are judged on the fine-mesh value (decision G2), so the outcome stays, unless a
 * number diverges: then the run is red, and a red run passes nothing.
 */

type Check = ResultSummary["quality"]["checks"][number]

/** Said on the two-mesh convergence check once a three-mesh study exists. */
export const CONVERGENCE_POINTER =
  "A three-mesh study was also run: see the mesh independence check."

/** The target inside the safety factor's band, in words; null when it is outside or unset. */
const targetInBand = (study: MeshStudy, target: number | null): string | null => {
  if (target === null) return null
  const sf = study.quantities.find((q) => q.quantity === "safetyFactor")
  if (sf === undefined || sf.status !== "band") return null
  const [lo, hi] = sf.interval
  return target >= lo && target <= hi
    ? `The target of ${formatFactor(target)} is within the mesh error band (${formatFactor(lo)} to ${formatFactor(hi)}): the verdict could change on a finer mesh. Run the mesh study with finer meshes to narrow it.`
    : null
}

/**
 * Pass for a band or mesh independence; warn when no band could be given or the target lies in
 * the band; fail when a trusted number diverges, which means a singularity was missed. Diverging
 * excluded regions are expected and only listed (`excluded`).
 */
export const meshIndependenceCheck = (study: MeshStudy, target: number | null): Check => {
  const statuses = study.quantities.map((q) => q.status)
  const inBand = targetInBand(study, target)
  const lead = leadQuantity(study)
  const message = [formatMeshStudy(study), ...(inBand === null ? [] : [inBand])].join(" ")
  const value = lead?.status === "band" ? { value: lead.gci * 100 } : {}
  const status =
    statuses.length === 0
      ? "warn"
      : statuses.includes("diverging")
        ? "fail"
        : inBand !== null || statuses.some((s) => s !== "band" && s !== "independent")
          ? "warn"
          : "pass"
  return { id: "meshIndependence", status, message, ...value }
}

const suffixed = (text: string, sentence: string | null): string =>
  sentence === null ? text : `${text} ${sentence}`

const unsuffixed = (text: string, sentence: string | null): string =>
  sentence !== null && text.endsWith(` ${sentence}`)
    ? text.slice(0, text.length - sentence.length - 1)
    : text

/**
 * The summary as it was before any mesh study: what `withMeshStudy` builds on, so a second study
 * replaces the first rather than adding to it.
 */
const withoutMeshStudy = (summary: StaticSummary): StaticSummary => {
  const { meshStudy, beforeMeshStudy, ...rest } = summary
  if (meshStudy === undefined) return summary
  const checks = rest.quality.checks
    .filter((c) => c.id !== "meshIndependence")
    .map((c) =>
      c.id === "convergence" ? { ...c, message: unsuffixed(c.message, CONVERGENCE_POINTER) } : c,
    )
  return {
    ...rest,
    verdict: beforeMeshStudy ?? {
      ...rest.verdict,
      detail: unsuffixed(rest.verdict.detail, meshBandSentence(meshStudy)),
    },
    quality: { badge: badgeOf(checks), checks },
  }
}

/**
 * An older Loadpath's run whose mesh study left it red, with the verdict it had before that study:
 * the next study starts from it, as it does for a run of this one.
 */
export const verdictBeforeStudy = (
  summary: ResultSummary,
): Pick<StaticSummary, "beforeMeshStudy"> => {
  const solved = staticSummaryOf(summary)
  if (solved?.meshStudy === undefined || solved.beforeMeshStudy !== undefined) return {}
  if (solved.quality.badge !== "red") return {}
  const before = withoutMeshStudy(solved)
  return { beforeMeshStudy: trustedVerdict(before.verdict, before.quality) }
}

/**
 * `summary` with `study` as its mesh study. `printed`: whether the material is printed, which
 * keeps a run at "warning" whatever its checks (summary.ts in the server pipeline does the same).
 */
export const withMeshStudy = (
  summary: StaticSummary,
  study: MeshStudy,
  printed: boolean,
): StaticSummary => {
  const base = withoutMeshStudy(summary)
  if (base.status === "refused") return base
  const check = meshIndependenceCheck(study, base.peaks.safetyFactor.target)
  const checks = [
    ...base.quality.checks.map((c) =>
      c.id === "convergence" ? { ...c, message: suffixed(c.message, CONVERGENCE_POINTER) } : c,
    ),
    check,
  ]
  const { verdict, quality, badge } = concluded(
    { ...base.verdict, detail: suffixed(base.verdict.detail, meshBandSentence(study)) },
    checks,
  )
  return {
    ...base,
    status: badge !== "green" || printed ? "warning" : "ok",
    verdict,
    quality,
    meshStudy: study,
    ...(badge === "red" ? { beforeMeshStudy: base.verdict } : {}),
  }
}
