import type { FaceId, MarkupSnapshot } from "@loadpath/contracts"
import { facesPlace } from "@loadpath/study"
import type { StudySnapshot } from "../protocol"
import type { Callout } from "./probe"
import { facesToTokens, type SelectorJson, tokensToSelector } from "./selection"
import { partPlaces } from "./study-view"

/*
 * Review notes as the app shows them: what a new note would be put on, in words, and a pin for
 * each open note that has a place on the part now. A resolved or rejected note, or one whose faces
 * are gone, stays in the list only.
 */

/** What a new note goes on: the selected faces, else the weakest spot of current results. */
export interface NoteTarget {
  /** Faces, or "weakest": the weakest spot of current results. */
  readonly on: SelectorJson
  /** In words, for "Note on …". */
  readonly where: string
}

export function noteTarget(snap: StudySnapshot, selection: readonly FaceId[]): NoteTarget | null {
  const places = partPlaces(snap)
  if (places === null) return null
  const on = selection.length > 0 ? tokensToSelector(facesToTokens(selection, snap)) : null
  if (on !== null) return { on, where: facesPlace(places, selection) }
  return snap.results !== null && !snap.results.stale
    ? { on: "weakest", where: "the weakest spot" }
    : null
}

/** "note-3" as people read it. */
export const noteLabel = (m: Pick<MarkupSnapshot, "id">): string => `Note ${m.id.slice(5)}`

/** The note's opening words, short enough for a pin. */
export function noteGist(text: string, max = 32): string {
  const line = text.split("\n")[0] ?? ""
  return line.length <= max ? line : `${line.slice(0, max - 1).trimEnd()}…`
}

/** Pins for the open notes that have a place now, riding the deformed shape when one is drawn. */
export function noteCallouts(
  markups: readonly MarkupSnapshot[],
  shiftAt: (at: readonly [number, number, number]) => readonly [number, number, number] = () => [
    0, 0, 0,
  ],
): Callout[] {
  return markups.flatMap((m) =>
    m.state.status !== "open" || m.anchor.status === "gone"
      ? []
      : [
          {
            key: m.id,
            at: m.anchor.at,
            shift: shiftAt(m.anchor.at),
            label: noteLabel(m),
            text: noteGist(m.text),
            tone: "note" as const,
          },
        ],
  )
}
