import { featureHandles } from "@loadpath/server"
import { type FeatureHandle, withHandles } from "@loadpath/text"
import { Result } from "effect"
import type { Backend } from "./backend.ts"
import type { ToolReply } from "./tool.ts"

/**
 * Every text reply names features the way people read them and with the handle an agent acts on:
 * "next to the front hole in the base (hole1)". The handles are read from the study once per
 * part and forgotten when the study changes.
 */
export const handleNamer = (backend: Backend): ((reply: ToolReply) => Promise<ToolReply>) => {
  let handles: readonly FeatureHandle[] | null = null
  backend.subscribe((e) => {
    // Looks and progress never change the part.
    if (e.type !== "command.read" && e.type !== "run.progress") handles = null
  })
  const current = async (): Promise<readonly FeatureHandle[]> => {
    if (handles !== null) return handles
    const snap = await backend.snapshot()
    const g = Result.isSuccess(snap) ? snap.success.geometry : null
    handles = g?.status === "loaded" ? featureHandles(g) : []
    return handles
  }
  return async (reply) => {
    // A JSON reply's text is its structured content; the two stay the same.
    if (reply.structuredContent !== undefined) return reply
    if (!reply.content.some((b) => b.type === "text")) return reply
    const known = await current()
    return {
      ...reply,
      content: reply.content.map((b) =>
        b.type === "text" ? { ...b, text: withHandles(b.text, known) } : b,
      ),
    }
  }
}
