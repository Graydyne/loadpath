import { GeometryQueryResultSchema, type FaceId } from "@loadpath/contracts"
import { Result, Schema } from "effect"
import { useEffect, useState } from "react"
import { looksLikeFaceExpression } from "@loadpath/contracts"
import { describeMatches, isMidTerm, queryErrorSentence } from "@/lib/selector-query"
import type { ExecResult } from "@/protocol/rpc"
import { exec } from "@/state/session-store"
import { useUi } from "@/state/ui-store"

/** What a typed selector string matches, as the server resolves it. */
export type QueryPreview =
  | { readonly state: "idle" }
  | { readonly state: "pending" }
  | {
      readonly state: "match"
      readonly text: string
      readonly faces: readonly FaceId[]
      readonly sentence: string
    }
  | { readonly state: "error"; readonly text: string; readonly sentence: string }

const decode = Schema.decodeUnknownResult(GeometryQueryResultSchema)
const DEBOUNCE_MS = 250

/** The preview a `geometry.query` answer gives. */
function previewOf(query: string, res: ExecResult): QueryPreview {
  if (!res.ok) return { state: "error", text: query, sentence: queryErrorSentence(res.error) }
  const result = decode(res.value)
  if (Result.isFailure(result))
    return { state: "error", text: query, sentence: "The server's answer was not understood." }
  const matches = result.success.matches
  return {
    state: "match",
    text: query,
    faces: [...new Set(matches.flatMap((m) => m.faces))],
    sentence: describeMatches(matches),
  }
}

/**
 * Ask the session what `query` matches, after a short debounce, and report it. The matched faces
 * are this query's viewport preview from its own answer; an error previews nothing, and
 * cancelling (the next keystroke, unmounting) takes the preview back. Returns the cancel.
 */
export function previewQuery(query: string, onPreview: (p: QueryPreview) => void): () => void {
  let live = true
  const timer = setTimeout(() => {
    void exec({ cmd: "geometry.query", target: { query } }, { quiet: true }).then((res) => {
      if (!live) return
      const p = previewOf(query, res)
      onPreview(p)
      useUi.getState().setPreview("query", p.state === "match" ? p.faces : null)
    })
  }, DEBOUNCE_MS)
  return () => {
    live = false
    clearTimeout(timer)
    useUi.getState().setPreview("query", null)
  }
}

/**
 * Debounced `geometry.query` for a CadQuery-style string: the faces it matches in place words, or
 * the server's parse error as one sentence. Idle while `text` is a name or a term is half typed.
 */
export function useQueryPreview(text: string): QueryPreview {
  const [preview, setPreview] = useState<QueryPreview>({ state: "idle" })
  const query = text.trim()
  const active = looksLikeFaceExpression(text) && !isMidTerm(text)
  useEffect(() => {
    if (!active || query === "") return
    return previewQuery(query, setPreview)
  }, [query, active])
  if (!active) return { state: "idle" }
  // A preview for older text is stale: wait rather than show the wrong faces.
  return preview.state !== "idle" && preview.state !== "pending" && preview.text === query
    ? preview
    : { state: "pending" }
}
