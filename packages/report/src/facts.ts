import { authorName } from "@loadpath/contracts"
import {
  DISCLAIMER,
  LABELS,
  NO_SINGULARITIES,
  REFUSED_RESULTS,
  STATUS_WORD,
  type ReportDocument,
  type ReportSetupRow,
  type ReportTable,
  figureCaption,
  headlineText,
  verdictDetail,
} from "./model"

/*
 * Every sentence, number and name a reader can find in the report, in reading order. Each format
 * (HTML, PDF, Word) must carry all of them; the parity test reads each file's text back and
 * checks. Facts are short enough that a printed line break cannot fall inside a word of one.
 */

const setupFacts = (rows: readonly ReportSetupRow[]): string[] =>
  rows.flatMap((row) => [
    row.item,
    row.details,
    ...row.facts,
    ...(row.note === null ? [] : [row.note]),
    ...(row.hash === null ? [] : [row.hash]),
    row.by === null ? LABELS.defaultAuthor : authorName(row.by),
  ])

const tableFacts = (t: ReportTable): string[] => [...t.columns, ...t.rows.flat()]

export function reportFacts(m: ReportDocument): readonly string[] {
  const r = m.results
  const facts: (string | readonly string[])[] = [m.header.title, m.header.sub]
  for (const f of m.document) facts.push(f.label, f.value)
  if (r !== null) {
    facts.push(headlineText(r.verdict.headline), verdictDetail(r.verdict), r.verdict.notes)
    facts.push(LABELS.keyResults)
    if (r.keyResults === "refused") facts.push(REFUSED_RESULTS)
    else for (const k of r.keyResults) facts.push(k.quantity, k.line)
  }
  if (m.images.hero !== null) facts.push(figureCaption(m.images.hero))
  facts.push(LABELS.setup, LABELS.setupColumns, setupFacts(m.setup))
  if (m.images.setup !== null) facts.push(figureCaption(m.images.setup))
  facts.push(LABELS.mesh, setupFacts(m.mesh))
  if (r !== null) {
    for (const f of m.images.results) facts.push(figureCaption(f))
    if (r.reactions !== null) {
      facts.push(LABELS.reactions, LABELS.reactionColumns)
      for (const row of r.reactions.rows) facts.push(row.name, row.cells)
      facts.push(LABELS.sumOfReactions, r.reactions.sum)
      facts.push(LABELS.appliedLoads, r.reactions.applied)
    }
    if (r.singularities !== null) {
      facts.push(LABELS.singularities)
      if (r.singularities.length === 0) facts.push(NO_SINGULARITIES)
      for (const s of r.singularities) facts.push(s.place, s.text)
    }
    facts.push(LABELS.checks, LABELS.checkColumns)
    for (const c of r.checks) facts.push(STATUS_WORD[c.status], c.label, c.text)
    if (r.meshStudy !== null) {
      facts.push(LABELS.meshStudy, r.meshStudy.sentence, tableFacts(r.meshStudy))
    }
  }
  if (m.warnings.length > 0) facts.push(LABELS.warnings, m.warnings)
  if (m.notes.length > 0) {
    facts.push(LABELS.notes, LABELS.notesColumns)
    for (const note of m.notes) {
      facts.push(note.where, note.text, authorName(note.by))
      for (const reply of note.replies) facts.push(`${authorName(reply.author)}: ${reply.text}`)
    }
  }
  facts.push(LABELS.assumptions, r?.assumptions ?? [], DISCLAIMER)
  facts.push(LABELS.appendixTools, LABELS.toolColumns)
  for (const t of r?.toolchainRows ?? []) facts.push(t.label, t.value)
  if (r !== null && r.numbers.rows.length > 0)
    facts.push(LABELS.appendixNumbers, tableFacts(r.numbers))
  if (m.history.rows.length > 0) {
    facts.push(LABELS.history, LABELS.historyColumns)
    if (m.history.earlier !== null) facts.push(m.history.earlier)
    for (const row of m.history.rows) {
      facts.push(row.time, row.text)
      if (row.author !== null) facts.push(authorName(row.author))
    }
  }
  // Empty strings (a criteria row has no lead) say nothing.
  return facts.flat().filter((f) => f.trim() !== "")
}
