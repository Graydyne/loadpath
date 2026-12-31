import {
  type MarkupChanged,
  type MarkupSnapshot,
  type MarkupsListed,
  anchorWords,
  authorName,
} from "@loadpath/contracts"

/*
 * Review notes in lines an agent or a terminal reads: one block per note, where it is in words
 * first (moved, waiting, gone or stale said plainly), then what it says and the replies.
 */

const stateText = (state: MarkupSnapshot["state"]): string => {
  switch (state.status) {
    case "open":
      return "open"
    case "resolved":
      return `resolved by ${authorName(state.by)}`
    case "rejected":
      return `rejected by ${authorName(state.by)}: ${state.reason}`
  }
}

const noteLines = (m: MarkupSnapshot): string[] => [
  `${m.id} (${stateText(m.state)}): ${anchorWords(m.anchor)}`,
  `  ${authorName(m.author)}: ${m.text}`,
  ...m.replies.map((r) => `  ${authorName(r.author)}: ${r.text}`),
]

export const formatMarkups = (listed: MarkupsListed): string => {
  if (listed.markups.length === 0) return "No review notes yet."
  const open = listed.markups.filter((m) => m.state.status === "open").length
  const where =
    listed.file === null ? "kept with the session until the study is saved" : `in ${listed.file}`
  return [
    `${listed.markups.length} review ${listed.markups.length === 1 ? "note" : "notes"}, ${open} open, ${where}:`,
    ...listed.markups.flatMap(noteLines),
  ].join("\n")
}

export const formatMarkupChanged = (changed: MarkupChanged): string =>
  [`${changed.change}.`, ...noteLines(changed.markup)].join("\n")
