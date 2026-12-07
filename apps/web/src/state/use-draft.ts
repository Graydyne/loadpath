import { useEffect } from "react"
import { type Draft, draftKey } from "../lib/draft-preview"
import { useUi } from "./ui-store"

/**
 * Show the open panel's draft on the part: `command` is exactly what its OK sends (null while it
 * cannot be sent), `faces` what its selection box holds. Taken back when the panel goes.
 */
export function useDraft(command: Draft["command"] | null, faces: Draft["faces"]): void {
  const draft: Draft | null = command === null ? null : { command, faces }
  const key = draftKey(draft)
  useEffect(() => {
    useUi.getState().setDraft(key === "" ? null : (JSON.parse(key) as Draft))
  }, [key])
  useEffect(() => () => useUi.getState().setDraft(null), [])
}
