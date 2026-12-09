import { type SessionEvent, diffLine } from "@loadpath/contracts"
import { verdictLine } from "@loadpath/text"
import type { Backend } from "./backend.ts"
import type { ToolReply } from "./tool.ts"

/*
 * The part's file may change between two of the agent's calls: a CAD tool, the person or another
 * agent exports it again. The next reply says so, and when the study re-ran on its own
 * (study.follow), what the run found and how its verdict changed. What happens during one of the
 * agent's own calls is that call's reply to tell, so it is left out here.
 */

const changedLine = (event: Extract<SessionEvent, { readonly type: "part.changed" }>): string =>
  event.autoRerun
    ? `The part's file ${event.file} changed on disk since your last command; the study re-imports it and runs again on its own.`
    : `The part's file ${event.file} changed on disk since your last command: send study_run with reimport: true to read it again and see how the verdict changes.`

/** The lines one event adds between calls; none for most events. */
const linesOf = (event: SessionEvent): readonly string[] => {
  if (event.type === "part.changed") return [changedLine(event)]
  // A run that read a changed part again on its own: its verdict, and what changed.
  if (event.type === "run.finished" && event.summary.diff?.partChanged === true)
    return [`The study ran again: ${verdictLine(event.summary)}`, diffLine(event.summary.diff)]
  return []
}

export interface PartChanges {
  /** One of the agent's calls has started; events until it ends are its own reply's to tell. */
  readonly callStarted: () => void
  readonly callEnded: () => void
  /** `reply` with what happened to the part's file since the last reply, which is then forgotten. */
  readonly withChanges: (reply: ToolReply) => ToolReply
}

export const followPartChanges = (backend: Backend): PartChanges => {
  let pending: string[] = []
  let calls = 0
  backend.subscribe((event) => {
    if (calls === 0) pending = pending.concat(linesOf(event))
  })
  return {
    callStarted: () => {
      calls += 1
    },
    callEnded: () => {
      calls = Math.max(0, calls - 1)
    },
    withChanges: (reply) => {
      const lines = pending
      pending = []
      if (lines.length === 0) return reply
      if (reply.structuredContent === undefined)
        return { ...reply, content: [...reply.content, { type: "text", text: lines.join("\n") }] }
      const structuredContent = { ...reply.structuredContent, partChanges: lines }
      const content =
        reply.textIsJson === true
          ? [{ type: "text" as const, text: JSON.stringify(structuredContent) }]
          : [...reply.content, { type: "text" as const, text: lines.join("\n") }]
      return { ...reply, content, structuredContent }
    },
  }
}
