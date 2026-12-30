import type { ToolReply } from "./tool.ts"

/**
 * `reply` with something the agent should know besides the answer: a last line of text, and on a
 * structured result a field of its own (a JSON reply's text is its structured result again).
 */
export const withNote = (
  reply: ToolReply,
  note: { readonly line: string; readonly field: string; readonly value: unknown },
): ToolReply => {
  const line = { type: "text" as const, text: note.line }
  if (reply.structuredContent === undefined) return { ...reply, content: [...reply.content, line] }
  const structuredContent = { ...reply.structuredContent, [note.field]: note.value }
  const content =
    reply.textIsJson === true
      ? [{ type: "text" as const, text: JSON.stringify(structuredContent) }]
      : [...reply.content, line]
  return { ...reply, content, structuredContent }
}
