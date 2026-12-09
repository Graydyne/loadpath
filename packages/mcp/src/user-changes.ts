import type { HistoryEntry, SessionEvent } from "@loadpath/contracts"
import type { Backend } from "./backend.ts"
import type { ToolReply } from "./tool.ts"

/*
 * Bridged to the app, the person may change the study between two of the agent's calls. Each
 * reply says what they changed since the agent's last one, in the history's own sentences (place
 * words, never ids), so the agent does not build on a setup that is gone. Changes by agents, this
 * one included, are left out; so is everything before the agent's first call, which it reads
 * from the study itself.
 */

/** At most this many changes are spelt out; the rest are counted. */
const SHOWN = 3
/** A change longer than this is cut, so one long sentence cannot crowd the reply. */
const LONGEST = 110

const clip = (s: string): string => (s.length <= LONGEST ? s : `${s.slice(0, LONGEST - 1)}…`)

/** "Updated the force …" reads on after "changed:" as "updated the force …"; "MPa …" stays. */
const lowerFirst = (s: string): string =>
  /^[A-Z][a-z]/.test(s) ? `${s[0]?.toLowerCase() ?? ""}${s.slice(1)}` : s

const said = (entry: HistoryEntry): string | null =>
  entry.sentence === undefined || entry.sentence === "" ? null : entry.sentence

/** The person's changes one session event carries, each as a sentence. */
const personChanges = (event: SessionEvent): readonly string[] => {
  if (event.type === "command.applied") {
    const sentence = said(event.entry)
    return event.entry.author.kind === "human" && sentence !== null ? [lowerFirst(sentence)] : []
  }
  if (event.type === "study.changed" && event.reason !== "open" && event.by.kind === "human") {
    const verb = event.reason === "undo" ? "undid" : "redid"
    return event.entries.flatMap((e) => {
      const sentence = said(e)
      return sentence === null ? [] : [`${verb} "${lowerFirst(sentence)}"`]
    })
  }
  return []
}

/** The reply line for these changes; null when there are none. */
const changesLine = (changes: readonly string[]): string | null => {
  if (changes.length === 0) return null
  const shown = changes.slice(0, SHOWN).map(clip)
  const more = changes.length - shown.length
  return `Since your last command, the user changed: ${shown.join("; ")}${more > 0 ? `; and ${more} more (history in study_snapshot)` : ""}.`
}

export interface UserChanges {
  /** The agent's call has started: from its first call on, the person's changes are kept. */
  readonly callStarted: () => void
  /** `reply` with the person's changes since the last reply, which are then forgotten. */
  readonly withChanges: (reply: ToolReply) => ToolReply
}

/**
 * Follow the person's changes on a bridged backend, for as long as it lives (the MCP server's
 * whole life); headless, nobody else is in the study.
 */
export const followUserChanges = (backend: Backend): UserChanges => {
  if (backend.mode === "headless")
    return { callStarted: () => undefined, withChanges: (reply) => reply }
  let pending: string[] = []
  let following = false
  backend.subscribe((event) => {
    if (following) pending = pending.concat(personChanges(event))
  })
  return {
    callStarted: () => {
      following = true
    },
    withChanges: (reply) => {
      const changes = pending
      pending = []
      const line = changesLine(changes)
      if (line === null) return reply
      if (reply.structuredContent === undefined)
        return { ...reply, content: [...reply.content, { type: "text", text: line }] }
      const structuredContent = { ...reply.structuredContent, userChanges: changes }
      const content =
        reply.textIsJson === true
          ? [{ type: "text" as const, text: JSON.stringify(structuredContent) }]
          : [...reply.content, { type: "text" as const, text: line }]
      return { ...reply, content, structuredContent }
    },
  }
}
