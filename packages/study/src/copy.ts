import type { AnalysisInput, Author, ItemKind } from "@loadpath/contracts"
import { Result } from "effect"
import { ANALYSIS_KIND, setAnalysis } from "./analysis-kinds"
import { describeItem, itemLabel } from "./describe"
import { loadedGeometry, type Recorded, type Study } from "./model"

/*
 * study.copy: the open study's setup as a new study, optionally of another analysis type. What a
 * type accepts comes only from ANALYSIS_KIND (its `items` uses and criteria keys), never from a
 * comparison of types here.
 */

/** How a sentence names every item of a kind. */
const KIND_WORDS: { readonly [K in ItemKind]: string } = {
  support: "fixtures",
  load: "loads",
  refine: "mesh controls",
}

export interface CopyRequest {
  /** The copy's name. */
  readonly name: string
  /** The copy's type and settings; absent keeps the study's own. */
  readonly analysis?: AnalysisInput
  /** The file the copy is made from, as history names it. */
  readonly from: string
}

export interface Copied {
  readonly study: Study
  /** Labels of the items the copy kept. */
  readonly kept: readonly string[]
  /** One sentence per item or criterion the copy's type left out, and why. */
  readonly dropped: readonly string[]
}

const capitalise = (s: string): string => `${s.charAt(0).toUpperCase()}${s.slice(1)}`

/**
 * The copy: same geometry link, named sets, material and mesh settings; the items and criteria
 * its type accepts; the history so far (it holds who set the material and sets) plus one entry
 * saying where the copy came from and what it left out.
 */
export const copyStudy = (
  study: Study,
  request: CopyRequest,
  author: Author,
  at: Date = new Date(),
): Copied => {
  const set = Result.getOrElse(
    setAnalysis(
      study.analysis,
      request.analysis === undefined
        ? { cmd: "study.set", name: request.name }
        : { cmd: "study.set", name: request.name, analysis: request.analysis },
    ),
    // Without criteria in the command setAnalysis cannot refuse; keep the study's own if it did.
    () => ({ analysis: study.analysis, changedTo: null, dropped: [] as readonly string[] }),
  )
  const kind = ANALYSIS_KIND[set.analysis.type]
  const title = kind.title.toLowerCase()
  const geometry = loadedGeometry(study)
  const items = study.items.filter((item) => kind.items[item.kind] !== "ignored")
  const droppedItems = study.items
    .filter((item) => kind.items[item.kind] === "ignored")
    .map(
      (item) =>
        `${itemLabel(item)}, ${describeItem(item, geometry)}: a ${title} study does not use ${KIND_WORDS[item.kind]}.`,
    )
  const droppedCriteria = set.dropped.map(
    (words) => `${capitalise(words)}: a ${title} study does not judge by it.`,
  )
  const dropped = [...droppedItems, ...droppedCriteria]
  const sentence = [
    `Copied from ${request.from} as ${JSON.stringify(request.name)}, a ${title} study`,
    dropped.length === 0 ? "" : `; left out ${dropped.length} the new type does not use`,
  ].join("")
  const entry: Recorded = {
    id: `h-${study.history.length + 1}`,
    cmd: {
      cmd: "study.set",
      name: request.name,
      ...(request.analysis === undefined ? {} : { analysis: request.analysis }),
    },
    author,
    at: at.toISOString(),
    sentence,
  }
  return {
    study: {
      ...study,
      name: request.name,
      analysis: set.analysis,
      items,
      history: [...study.history, entry],
    },
    kept: items.map(itemLabel),
    dropped,
  }
}
