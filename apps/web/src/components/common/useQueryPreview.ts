import { GeometryQueryResultSchema, type FaceId } from "@loadpath/contracts"
import { Result, Schema } from "effect"
import { useEffect, useState } from "react"
import { looksLikeFaceExpression } from "@loadpath/contracts"
import { describeMatches, isMidTerm, queryErrorSentence } from "@/lib/selector-query"
import { exec } from "@/state/session-store"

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
    let live = true
    const timer = setTimeout(() => {
      void exec({ cmd: "geometry.query", target: { query } }, { quiet: true }).then((res) => {
        if (!live) return
        if (!res.ok) {
          setPreview({ state: "error", text: query, sentence: queryErrorSentence(res.error) })
          return
        }
        const result = decode(res.value)
        if (Result.isFailure(result)) {
          setPreview({
            state: "error",
            text: query,
            sentence: "The server's answer was not understood.",
          })
          return
        }
        const matches = result.success.matches
        setPreview({
          state: "match",
          text: query,
          faces: [...new Set(matches.flatMap((m) => m.faces))],
          sentence: describeMatches(matches),
        })
      })
    }, DEBOUNCE_MS)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [query, active])
  if (!active) return { state: "idle" }
  // A preview for older text is stale: wait rather than show the wrong faces.
  return preview.state !== "idle" && preview.state !== "pending" && preview.text === query
    ? preview
    : { state: "pending" }
}
