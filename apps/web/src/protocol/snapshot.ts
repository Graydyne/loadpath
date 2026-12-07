import type { StudySnapshot } from "@loadpath/contracts"

/*
 * The snapshot schema lives in @loadpath/contracts (the server builds its type from it); the
 * browser decodes every snapshot with it. Below are the narrower views the UI uses.
 */
export {
  FieldRefSchema,
  StudySnapshotSchema,
  TessellationRefSchema,
  type FieldRef,
  type GeometrySnapshot,
  type HistorySnapshot,
  type ItemSnapshot,
  type ProposalSnapshot,
  type ResultsSnapshot,
  type RunSnapshot,
  type StudySnapshot,
  type TessellationRef,
} from "@loadpath/contracts"

export type LoadedGeometry = Extract<StudySnapshot["geometry"], { status: "loaded" }>
export type ResultFields = NonNullable<NonNullable<StudySnapshot["results"]>["fields"]>
export type ResultSkinRef = NonNullable<NonNullable<StudySnapshot["results"]>["skin"]>
export type SelectionSnapshot = StudySnapshot["selections"][number]
export type MaterialSnapshot = NonNullable<StudySnapshot["material"]>
