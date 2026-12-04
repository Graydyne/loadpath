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

/** `reply` with the user's selection: a last line, or a `selection` field on a JSON reply. */
export const withSelection = (reply: ToolReply, view: SelectionView): ToolReply => {
  if (reply.structuredContent !== undefined) {
    const structured = { ...reply.structuredContent, selection: view }
    return {
      ...reply,
      content: [{ type: "text", text: JSON.stringify(structured) }],
      structuredContent: structured,
    }
  }
  return { ...reply, content: [...reply.content, { type: "text", text: selectionLine(view) }] }
}
