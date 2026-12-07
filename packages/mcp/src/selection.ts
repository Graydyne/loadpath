import type { SelectionView } from "@loadpath/contracts"
import type { ToolReply } from "./tool.ts"

/*
 * A bridged reply ends with what the user has selected in the app, so "fix this hole" resolves
 * without another call. One short line: features by name, other faces by id (targets as
 * {"faces": [...]}), and the study tree item being edited.
 */

export const selectionLine = (view: SelectionView): string => {
  const parts = [
    ...(view.features.length > 0 ? [view.features.join(", ")] : []),
    ...(view.faces.length > 0 ? [`faces ${view.faces.join(", ")}`] : []),
    ...(view.item === null ? [] : [`item ${view.item.label} (${view.item.id})`]),
  ]
  return `Selected in the app: ${parts.length === 0 ? "nothing" : parts.join("; ")}.`
}

/**
 * `reply` with the user's selection: a `selection` field on a structured result, and a last line
 * of text (a JSON reply's text is its structured result again).
 */
export const withSelection = (reply: ToolReply, view: SelectionView): ToolReply => {
  if (reply.structuredContent === undefined) {
    return { ...reply, content: [...reply.content, { type: "text", text: selectionLine(view) }] }
  }
  const structuredContent = { ...reply.structuredContent, selection: view }
  const content =
    reply.textIsJson === true
      ? [{ type: "text" as const, text: JSON.stringify(structuredContent) }]
      : [...reply.content, { type: "text" as const, text: selectionLine(view) }]
  return { ...reply, content, structuredContent }
}
