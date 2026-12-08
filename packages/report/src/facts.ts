import {
  DISCLAIMER,
  LABELS,
  NO_SINGULARITIES,
  REFUSED_RESULTS,
  type ReportDocument,
  footerParts,
  headlineText,
  verdictDetail,
} from "./model"

/**
 * Every sentence, number and name a reader can find in the report, in reading order. Each format
 * (HTML, PDF, Word) must carry all of them; the parity test reads each file's text back and
 * checks. Facts are short enough that a printed line break cannot fall inside a word of one.
 */
export function reportFacts(m: ReportDocument): readonly string[] {
  const r = m.results
  const facts: string[] = [m.header.title, m.header.sub, m.header.generated, LABELS.analysis]
  if (r !== null) {
    facts.push(headlineText(r.verdict.headline), verdictDetail(r.verdict))
    for (const x of r.verdict.notes) facts.push(x)
    facts.push(LABELS.checks)
    for (const x of r.checks.flatMap((c) => [c.label, c.text])) facts.push(x)
    facts.push(LABELS.keyResults)
    if (r.keyResults === "refused" || r.reactions === null) facts.push(REFUSED_RESULTS)
    else {
      for (const x of r.keyResults.flatMap((k) => [k.quantity, k.line])) facts.push(x)
      facts.push(LABELS.reactions)
      for (const x of LABELS.reactionColumns) facts.push(x)
      for (const row of r.reactions.rows) {
        facts.push(row.name)
        for (const x of row.cells) facts.push(x)
      }
      facts.push(LABELS.sumOfReactions)
      for (const x of r.reactions.sum) facts.push(x)
      facts.push(LABELS.appliedLoads)
      for (const x of r.reactions.applied) facts.push(x)
    }
  }
  for (const f of [m.images.hero, ...m.images.rest]) if (f !== null) facts.push(f.caption)
  facts.push(LABELS.setup)
  for (const x of LABELS.setupColumns) facts.push(x)
  for (const row of m.setup) {
    facts.push(row.item, row.details)
    for (const x of row.facts) facts.push(x)
    if (row.note !== null) facts.push(row.note)
    if (row.hash !== null) facts.push(row.hash)
    facts.push(row.by === null ? LABELS.defaultAuthor : row.by.name)
  }
  if (r !== null && r.singularities !== null) {
    facts.push(LABELS.singularities)
    if (r.singularities.length === 0) facts.push(NO_SINGULARITIES)
    for (const s of r.singularities) facts.push(s.place, s.text)
  }
  if (m.notes.length > 0) {
    facts.push(LABELS.notes)
    for (const x of LABELS.notesColumns) facts.push(x)
    for (const note of m.notes) {
      facts.push(note.where, note.text, note.by.name)
      for (const reply of note.replies) facts.push(`${reply.author.name}: ${reply.text}`)
    }
  }
  if (m.history.rows.length > 0) {
    facts.push(LABELS.history)
    for (const x of LABELS.historyColumns) facts.push(x)
    if (m.history.earlier !== null) facts.push(m.history.earlier)
    for (const row of m.history.rows) {
      facts.push(row.time, row.text)
      if (row.author !== null) facts.push(row.author.name)
    }
  }
  facts.push(DISCLAIMER)
  if (m.footer !== null) {
    for (const x of footerParts(m.footer)) facts.push(x)
  }
  // Empty strings (a criteria row has no lead) say nothing.
  return facts.filter((f) => f.trim() !== "")
}
