import {
  ANALYSIS_TITLE,
  ANALYSIS_TYPES,
  type AnalysisType,
  type ItemKind,
  type StudySnapshot,
} from "@loadpath/contracts"
import { ANALYSIS_KIND } from "@loadpath/study"

/*
 * The "Copy study" dialog's words: the file a copy is written to, the types it can be, and what a
 * type would leave out. What a type accepts comes from the study's ANALYSIS_KIND table, the same
 * one study.copy reads, so the warning and the server's answer agree.
 */

/** Every type a copy can be, with the name the tree gives it. */
export const COPY_TYPES: readonly { readonly type: AnalysisType; readonly title: string }[] =
  ANALYSIS_TYPES.map((type) => ({ type, title: ANALYSIS_TITLE[type] }))

/** "Bracket frequency" → "bracket-frequency.loadpath.json"; null when the name has no letters. */
export const copyFileName = (name: string): string | null => {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
  return slug === "" ? null : `${slug}.loadpath.json`
}

const KIND_WORDS: { readonly [K in ItemKind]: string } = {
  support: "fixtures",
  load: "loads",
  refine: "mesh controls",
}

/**
 * One line per item kind the type does not use, naming the items it would leave out:
 * "A frequency study does not use loads: Force-1 and Pressure-2 stay out of the copy."
 */
export const leftOut = (snap: StudySnapshot, type: AnalysisType): readonly string[] => {
  const kind = ANALYSIS_KIND[type]
  const title = kind.title.toLowerCase()
  return (Object.keys(KIND_WORDS) as ItemKind[]).flatMap((k) => {
    if (kind.items[k] !== "ignored") return []
    const labels = snap.items.filter((i) => i.kind === k).map((i) => i.label)
    if (labels.length === 0) return []
    const list =
      labels.length === 1 ? labels[0] : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`
    return [
      `A ${title} study does not use ${KIND_WORDS[k]}: ${list} ${labels.length === 1 ? "stays" : "stay"} out of the copy.`,
    ]
  })
}
