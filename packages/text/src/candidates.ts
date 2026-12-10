import { type Candidate, type DesignState, candidateVersionText } from "@loadpath/contracts"

/*
 * The design loop's list as text, for study_snapshot and the CLI: the goal, one row per
 * candidate (the best marked, an ineligible one with its reason inline), then which file version
 * the best was, since Loadpath never rewrites the CAD to go back to it.
 */

/** How many rows the text shows; JSON has every candidate. */
const SHOWN = 20

const trustWord: { readonly [B in Candidate["trust"]]: string } = {
  green: "trusted",
  amber: "trusted with caveats",
  red: "not trusted",
}

const row = (c: Candidate, best: number | null): string => {
  // A missed constraint is quoted in the reason, so the row says it once.
  const constraints = c.constraints.filter((k) => k.set && k.met).map((k) => k.text)
  const facts = [c.value ?? "unmeasured", ...constraints, trustWord[c.trust]].join(", ")
  const standing = c.n === best ? "BEST" : c.eligible ? "" : `can't count: it ${c.reason ?? ""}`
  return `  ${String(c.n).padStart(3)}  ${c.file}  ${facts}${standing === "" ? "" : `  ${standing}`}`
}

/** The goal, the candidates (the last SHOWN, and the best if older), and the best's version. */
export const formatDesign = (d: DesignState, now: Date = new Date()): string => {
  const lines = [`Goal: ${d.text}`]
  if (d.candidates.length === 0) {
    lines.push("No candidates yet: each run of a new version of the part adds one.")
    return lines.join("\n")
  }
  const recent = d.candidates.slice(-SHOWN)
  const best = d.candidates.find((c) => c.n === d.best) ?? null
  const shown = best === null || recent.includes(best) ? recent : [best, ...recent]
  const hidden = d.candidates.length - shown.length
  lines.push(`Candidates (${d.candidates.length}${hidden > 0 ? `, the last ${SHOWN} shown` : ""}):`)
  for (const c of shown) lines.push(row(c, d.best))
  lines.push(
    best === null
      ? "Best: none yet; no candidate is trusted and meets every constraint."
      : `Best: ${candidateVersionText(best, now)}`,
  )
  return lines.join("\n")
}
